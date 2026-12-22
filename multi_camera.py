"""Local sync and corner tracking workers for Klipe. Time convention B = A + offset."""
from motioncore.ffbin import ffmpeg as _ffmpeg
import sys,os,json,subprocess,math
from pathlib import Path
import numpy as np
RATE=4000
def pcm(src):
    out=subprocess.run([_ffmpeg(),'-nostdin','-v','error','-i',str(src),'-t','7200','-map','0:a:0','-vn','-ac','1','-ar',str(RATE),'-f','s16le','pipe:1'],stdout=subprocess.PIPE,check=True)
    return np.frombuffer(out.stdout,'<i2')

def wave(y):
    a=np.abs(y.astype('f'))
    return [round(float(x),3) for x in np.minimum(1,np.max(a[:len(y)//240*240].reshape(240,-1),axis=1)/max(1,np.percentile(a[::17],99.8)))]

def peak(x,y,limit):
    x,y=(np.diff(v.astype('f')) for v in (x,y))
    n=len(x)
    if n<RATE or min(x.std(),y.std())<2:return None
    size=1<<(2*n-1).bit_length()
    f=np.fft.rfft(y,size)*np.fft.rfft(x,size).conj()
    z=np.fft.irfft(f/(np.abs(f)+.05*np.abs(f).mean())**.7,size)
    span=min(round(limit*RATE),int(n*.6))
    z=np.abs(np.r_[z[-span:],z[:span+1]])
    i=int(z.argmax());d=i-span
    a,b=(x[:n-d],y[d:]) if d>=0 else (x[-d:],y[:n+d])
    corr=float(abs(np.dot(a,b))/max(1.,np.linalg.norm(a)*np.linalg.norm(b)))
    strength=float(z[i]/max(.001,z.std()))
    if strength<7 or corr<.045:return None
    return d,corr

def sync(a,b):
    n=min(len(a),len(b))
    if n<3*RATE:raise ValueError('São necessários pelo menos 3 s de áudio comum.')
    span=min(96*RATE,n)
    s=(n-span)//2
    # Silence or applause in the middle of a long recording can hide a good sync.
    result=None
    for start in dict.fromkeys((s,0,n-span,s//2,s+s//2)):
        x,y=a[start:start+span],b[start:start+span]
        if not x.any() or not y.any():continue
        result=peak(x,y,45)
        if result:break
    if not result:raise ValueError('Sem correspondência segura entre as vozes.')
    lag=result[0];lo=max(0,-lag);hi=min(len(a),len(b)-lag)
    width=min((hi-lo)//2,8*RATE)
    points=[]
    for t in np.linspace(lo,hi-width,9 if hi-lo>60*RATE else 5,dtype=int):
        hit=peak(a[t:t+width],b[t+lag:t+lag+width],.35)
        if hit:points.append(dict(time=round((t+width/2)/RATE,4),offset=(hit[0]+lag)/RATE,score=round(hit[1],4)))
    if len(points)<2:raise ValueError('Áudio insuficiente para confirmar a sincronia.')
    diff=np.array([q['offset'] for q in points])
    med=float(np.median(diff))
    pts=[q for q in points if abs(q['offset']-med)<=max(.04,3*np.median(abs(diff-med)))]
    if len(pts)<max(2,len(points)*.6):raise ValueError('O áudio apresenta cortes ou mudanças de sincronismo.')
    first,last=pts[0],pts[-1]
    return dict(offset=med,score=round(float(np.median([q['score'] for q in pts])),3),points=pts,
                driftMs=round(1000*(last['offset']-first['offset']),3),span=round(last['time']-first['time'],3),
                durationA=len(a)/RATE,durationB=len(b)/RATE,waves=[wave(a),wave(b)])
def follow(initial,gray,quad):
    import cv2 as cv
    mask=np.zeros_like(initial)
    cv.fillConvexPoly(mask,np.int32(quad),255)
    mask=cv.dilate(mask,np.ones((17,17),np.uint8))
    p=cv.goodFeaturesToTrack(initial,200,.002,5,mask=mask,blockSize=5)
    if p is None or len(p)<5:return None
    args=dict(winSize=(25,25),maxLevel=3)
    q,status,_=cv.calcOpticalFlowPyrLK(initial,gray,p,None,**args)
    back,good,_=cv.calcOpticalFlowPyrLK(gray,initial,q,None,**args)
    ok=((status*good).ravel()>0)&(np.linalg.norm(p-back,axis=2).ravel()<1.7)
    x,y=p[ok,0],q[ok,0]
    if len(x)<5:return None
    h,keep=cv.findHomography(x,y,cv.RANSAC,2.2) if len(x)>=12 else (None,None)
    def safe(h,keep):
        if h is None or keep.mean()<.48 or keep.sum()<5:return False
        dst=cv.perspectiveTransform(quad[None],h)[0]
        ratio=cv.contourArea(dst)/max(1,cv.contourArea(quad))
        return cv.isContourConvex(dst) and .55<ratio<1.7 and np.linalg.norm(dst-quad,axis=1).max()<initial.shape[1]*.24
    if safe(h,keep):
        span=cv.contourArea(cv.convexHull(x[keep.ravel()>0]))/cv.contourArea(quad)
        if span>.22:return cv.perspectiveTransform(quad[None],h)[0],int(keep.sum()),'perspective'
    m,keep=cv.estimateAffinePartial2D(x,y,ransacReprojThreshold=2)
    if m is None:return None
    h=np.vstack((m,[0,0,1]))
    if safe(h,keep):return cv.perspectiveTransform(quad[None],h)[0],int(keep.sum()),'similarity'

def track(src,s):
    import cv2 as cv
    cv.setNumThreads(2)
    pts=np.float32(s['points'])
    if pts.shape!=(4,2) or not np.isfinite(pts).all() or pts.min()<0 or pts.max()>1 or not cv.isContourConvex(pts) or cv.contourArea(pts,oriented=True)<.001:raise ValueError('Escolha os quatro cantos em sentido horário a partir do superior esquerdo.')
    fps=s['fps'];frames=round(s['seconds']*fps)
    cap=cv.VideoCapture(src)
    source=cap.get(cv.CAP_PROP_FPS)
    if not source:raise ValueError('Não foi possível decodificar a superfície.')
    i0=round(s['start']*source)
    cap.set(cv.CAP_PROP_POS_FRAMES,i0)
    poses=[];last=-1;fail=0
    for i in range(frames):
        index=round(i*source/fps)
        while last<index:
            ok,img=cap.read()
            if not ok:raise ValueError('O trecho excede o fim da fonte.')
            last+=1
        if not i:
            h,w=img.shape[:2];scale=np.float32([min(960,w),round(min(960,w)*h/w)])
            quad=pts*scale
        gray=cv.cvtColor(cv.resize(img,tuple(map(int,scale)),interpolation=cv.INTER_AREA),cv.COLOR_BGR2GRAY)
        gray=cv.createCLAHE(clipLimit=3,tileGridSize=(8,8)).apply(gray)
        if not i:
            ref=gray;prev=gray;current=quad;hit=(quad,0,'reference')
        else:
            hit=follow(ref,gray,quad)
            if hit is None and not fail:hit=follow(prev,gray,current)
        if hit is None:
            fail+=1
            if fail>round(fps*.32):raise ValueError(f'Rastreamento perdido no quadro {i}. Reduza a duração ou escolha uma região com textura.')
            poses.append(None);continue
        current,n,mode=hit;prev=gray
        if fail:
            old=np.float32(poses[-fail-1]['p'])
            for j in range(fail):
                poses[i-fail+j]=dict(p=(old+(current/scale-old)*((j+1)/(fail+1))).tolist(),n=0,mode='gap')
        fail=0
        poses.append(dict(p=(current/scale).round(6).tolist(),n=n,mode=mode))
    cap.release()
    if fail:raise ValueError('Fim da área encoberto. Encurte a duração.')
    return poses

def plane_keys(poses,width,height,fps,ratio=1.6):
    # Intrinsics are approximate. The marked rectangle anchors pose and distance.
    import cv2 as cv
    if not .25<=ratio<=4:raise ValueError('Confira a proporção da referência.')
    focal=max(width,height)*1.1
    k=np.array([[focal,0,width/2],[0,focal,height/2],[0,0,1]],dtype='d')
    rect=np.array([[-ratio,-1,0],[ratio,-1,0],[ratio,1,0],[-ratio,1,0]],dtype='d')
    keys=[]
    for row in poses:
        p=np.array(row['p'],dtype='d')*[width,height]
        valid,r,t=cv.solvePnP(rect,p,k,None,flags=cv.SOLVEPNP_ITERATIVE)
        if not valid or t[2,0]<=0:raise ValueError('Não foi possível estimar a distância até o plano.')
        repro=cv.projectPoints(rect,r,t,k,None)[0].reshape(4,2)
        if np.linalg.norm(repro-p,axis=1).max()>.13*np.linalg.norm(p[0]-p[2]):
            raise ValueError('Escolha um retângulo plano com proporção conhecida.')
        R=cv.Rodrigues(r)[0]
        # Screen Y points down. Convert to the renderer and factor Rz Rx Ry.
        D=np.diag([1,-1,-1]);R=D@R@D
        pitch=math.asin(np.clip(R[2,1],-1,1))
        yaw=math.atan2(-R[2,0],R[2,2]);roll=math.atan2(-R[0,1],R[1,1])
        x,y=cv.projectPoints(np.zeros((1,3)),r,t,k,None)[0].reshape(2)
        z=min(width/1080,height/1150)
        scale=max(.05,min(4,1.55*focal/(t[2,0]*480*z)))
        keys.append([x-width/2,height/2-y,scale,yaw,pitch,roll])
    arr=np.array(keys,dtype='d')
    arr[:,3:]=np.rad2deg(np.unwrap(arr[:,3:],axis=0))
    if len(arr)>2:
        arr[1:-1]=arr[:-2]*.2+arr[1:-1]*.6+arr[2:]*.2
    indices=np.unique(np.linspace(0,len(arr)-1,min(80,len(arr)),dtype=int))
    return {k:[[round(int(i)/fps,6),round(float(arr[i,j]),5)] for i in indices]
            for j,k in enumerate(('posX','posY','scale','camYaw','camPitch','camRoll'))}

def bake(out,s,poses):
    import cv2 as cv
    from PIL import Image,ImageFont,ImageDraw
    w,h=s['width'],s['height'];fps=s['fps']
    card=Image.new('RGBA',(640,324))
    draw=ImageDraw.Draw(card)
    draw.rounded_rectangle((0,0,639,323),radius=20,fill='#103438')
    draw.rounded_rectangle((18,18,621,305),radius=14,outline='#fbb643',width=5)
    lines=s['text'].split('|')
    for j,line in enumerate(lines):
        fontfile=str(Path('public/fonts/Montserrat-ExtraBold.ttf'))
        font=ImageFont.truetype(fontfile,108 if len(lines)>1 else 135)
        font=ImageFont.truetype(fontfile,min(font.size,int(font.size*540/max(1,font.getlength(line)))))
        x,y,r,b=font.getbbox(line)
        draw.text((320-(r+x)/2,(162 if len(lines)==1 else 103+j*119)-(b+y)/2),line,font=font,fill='#fff3d9' if j==0 else '#ffba3a')
    rgb=cv.cvtColor(np.array(card),cv.COLOR_RGBA2BGRA)
    a=np.float32([[0,0],[639,0],[639,323],[0,323]])
    ff=[_ffmpeg(),'-v','error','-nostdin','-f','rawvideo','-pix_fmt','bgr24','-s',f'{w*2}x{h}','-r',str(fps),'-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','12','-pix_fmt','yuv420p','-g','12','-movflags','+faststart','-n',out]
    buf=np.zeros((h,w*2,3),np.uint8)
    with subprocess.Popen(ff,stdin=subprocess.PIPE) as pipe:
        for pose in poses:
            dst=np.float32(pose['p'])*np.float32([w,h])
            m=cv.getPerspectiveTransform(a,dst)
            img=cv.warpPerspective(rgb,m,(w,h))
            buf[:,:w]=img[:,:,:3];buf[:,w:]=img[:,:,3:4]
            pipe.stdin.write(buf.tobytes())
        pipe.stdin.close()
        if pipe.wait():raise ValueError('Falha ao gerar a camada de perspectiva.')

if __name__=='__main__':
    try:
        s=json.loads(sys.stdin.buffer.read())
        if s['action']=='sync':r=sync(pcm(s['a']),pcm(s['b']))
        elif s['action']=='scene':
            from klipe_sfm import run
            r=run({**s,'suggest':True})
        else:
            poses=track(s['src'],s)
            if s['action']=='pose':
                r=dict(keys=plane_keys(poses,s['width'],s['height'],s['fps'],s['ratio']),gaps=sum(p['mode']=='gap' for p in poses))
            else:
                bake(s['out'],s,poses)
                r=dict(poses=poses)
        sys.stdout.buffer.write(json.dumps(r).encode())
    except ValueError as exc:sys.stdout.buffer.write(json.dumps(dict(error=str(exc))).encode())
