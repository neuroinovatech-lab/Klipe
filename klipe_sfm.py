"""Monocular camera and point cloud. No assumed rectangular surface."""
import cv2 as cv
import numpy as np
import math

class LostScene(ValueError):
    def __init__(self,frame,fps):
        self.frame=frame
        self.seconds=frame/fps
        super().__init__(f"Perda de referência em +{self.seconds:.2f} s. Confira se houve um corte ou oclusão.")

def observation(src,start,seconds,fps):
    cap=cv.VideoCapture(src)
    try:
        rate=cap.get(cv.CAP_PROP_FPS)
        if not rate:raise ValueError('Fonte indisponível.')
        cap.set(cv.CAP_PROP_POS_FRAMES,round(start*rate))
        prev=None;last=-1;points=None;ids=None;tracks=[]
        for i in range(round(seconds*fps)):
            while last<round(i*rate/fps):
                ok,img=cap.read()
                if not ok:raise ValueError('O trecho excede o arquivo.')
                last+=1
            h,w=img.shape[:2]
            sz=np.maximum(1,np.rint(np.array([w,h])*min(1,960/max(h,w))).astype(int))
            gray=cv.cvtColor(cv.resize(img,tuple(sz),interpolation=cv.INTER_AREA),cv.COLOR_BGR2GRAY)
            if prev is None:
                points=cv.goodFeaturesToTrack(gray,1300,.002,9,blockSize=5)
                if points is None or len(points)<40:raise ValueError('Pouca textura para encontrar pontos 3D.')
                ids=np.arange(len(points))
            elif last!=old:
                params=dict(winSize=(21,21),maxLevel=3,minEigThreshold=1e-5)
                b,s,e=cv.calcOpticalFlowPyrLK(prev,gray,points,None,**params)
                a,t,_=cv.calcOpticalFlowPyrLK(gray,prev,b,None,**params)
                valid=(s.ravel()==1)&(t.ravel()==1)&(np.linalg.norm((points-a).reshape(-1,2),axis=1)<.9)&(e.ravel()<24)
                ids=ids[valid];points=b[valid]
                if len(ids)<22:raise LostScene(i,fps)
            if not i:m=len(ids)
            track=np.full((m,2),np.nan);track[ids]=points.reshape(-1,2)
            tracks.append(track)
            prev=gray;old=last
        return np.array(tracks),tuple(sz)
    finally:cap.release()

def cloud(tracks,K):
    n=len(tracks);best=None
    for j in sorted(set(round((n-1)*v) for v in (1,.84,.68,.5,.34))):
        idx=np.flatnonzero(np.isfinite(tracks[j,:,0]))
        a,b=tracks[0,idx],tracks[j,idx]
        if len(a)<24:continue
        E,mask=cv.findEssentialMat(a,b,K,cv.RANSAC,.999,1.0)
        if E is None or E.shape!=(3,3):continue
        _,R,t,good=cv.recoverPose(E,a,b,K,mask=mask)
        use=good.ravel()!=0
        if use.sum()<max(20,.28*len(a)):continue
        x,y=a[use],b[use]
        # Reject a dominant homography, especially pure pan and zoom.
        _,inplane=cv.findHomography(x,y,cv.RANSAC,1.75)
        if inplane is None or inplane.mean()>.89:continue
        P0=K@np.eye(3,4);P1=K@np.column_stack((R,t))
        xyzw=cv.triangulatePoints(P0,P1,x.T,y.T)
        with np.errstate(invalid='ignore',divide='ignore'):
            X=(xyzw[:3]/xyzw[3]).T
        valid=np.isfinite(X).all(1)&(X[:,2]>.4)&(X[:,2]<49)&((X@R.T+t.ravel())[:,2]>.4)
        if valid.sum()<20:continue
        if cv.contourArea(cv.convexHull(x[valid].astype('f')))<K[0,2]*K[1,2]*.22:continue
        score=valid.sum()*(1-inplane.mean())**.5
        if best is None or score>best[0]:best=(score,X[valid].copy(),idx[use][valid])
    if best is None:raise ValueError('Sem paralaxe confiável. Escolha outro instante com deslocamento lateral da câmera e objetos a diferentes distâncias.')
    return best[1:]

def solve(tracks,sz,w,h,fps,anchor,focal=1.05,size=1):
    if len(tracks)<6:raise ValueError('São necessários ao menos seis quadros.')
    W,H=map(int,sz);f=focal*max(W,H)
    K=np.array([[f,0,W/2],[0,f,H/2],[0,0,1]],dtype='d')
    X,idx=cloud(tracks,K)
    a=np.array(anchor)*[W,H];dist=np.linalg.norm(tracks[0,idx]-a,axis=1)
    near=dist.argsort()[:7]
    if dist[near[0]]>.22*max(W,H):raise ValueError('Âncora longe da nuvem. Escolha um detalhe fixo e com textura.')
    z=np.median(X[near,2]);center=np.linalg.solve(K,np.r_[a,1])*z
    poses=[];errors=[];cams=[];gaps=0;bad=0
    for i,obs in enumerate(tracks[:,idx]):
        v=np.isfinite(obs[:,0])
        good=False
        if v.sum()>=12:
            ok,r,t,inl=cv.solvePnPRansac(X[v],obs[v],K,None,iterationsCount=150,reprojectionError=2.7,confidence=.998,flags=cv.SOLVEPNP_EPNP)
            if ok and len(inl)>=max(12,.48*v.sum()):
                p=X[v][inl.ravel()];q=obs[v][inl.ravel()]
                r,t=cv.solvePnPRefineLM(p,q,K,None,r,t)
                R=cv.Rodrigues(r)[0]
                E=np.linalg.norm(cv.projectPoints(p,r,t,K,None)[0].reshape(-1,2)-q,axis=1)
                xyz=R@center+t.ravel()
                good=xyz[2]>.1*z and np.median(E)<1.9 and np.mean((p@R.T+t.ravel())[:,2]>0)>.96
                if good:
                    u,vv,_=K@xyz/xyz[2]
                    D=np.diag([1,-1,-1]);M=D@R@D
                    pitch=math.asin(np.clip(M[2,1],-1,1))
                    yaw=math.atan2(-M[2,0],M[2,2]);roll=math.atan2(-M[0,1],M[1,1])
                    poses.append([(u/W-.5)*w,(.5-vv/H)*h,np.clip(size*z/xyz[2],.06,4),yaw,pitch,roll])
                    errors.append(float(np.median(E)));cams.append([i,*r.ravel().tolist(),*t.ravel().tolist()]);bad=0
        if not good:
            gaps+=1;bad+=1;poses.append([np.nan]*6)
            if i==0 or i==len(tracks)-1 or bad>2 or gaps>.07*len(tracks):
                raise ValueError('A cena mudou ou perdeu referências. Reduza o trecho ou altere a distância focal.')
    arr=np.array(poses)
    valid=np.flatnonzero(np.isfinite(arr[:,0]))
    arr[valid,3:]=np.rad2deg(np.unwrap(arr[valid,3:],axis=0))
    for col in arr.T:col[:]=np.interp(np.arange(len(arr)),valid,col[valid])
    if np.max(np.linalg.norm(np.diff(arr[:,:2],axis=0),axis=1))>.16*max(w,h) or np.abs(np.diff(arr[:,3:],axis=0)).max()>12:
        raise ValueError('Mudança de pose brusca. Revise o trecho.')
    arr[1:-1]=arr[:-2]*.2+arr[1:-1]*.6+arr[2:]*.2
    # Distribua até 80 chaves nos movimentos que mais se afastam da interpolação.
    indices=np.arange(len(arr))
    if len(arr)>80:
        norm=arr/np.array([w/1920,h/1080,.002,.09,.09,.09])
        chosen=[0,len(arr)-1]
        while len(chosen)<80:
            approx=np.array([np.interp(indices,chosen,col[chosen]) for col in norm.T]).T
            deviation=np.abs(norm-approx).max(axis=1)
            if deviation.max()<.2 and len(chosen)>=12:break
            if deviation.max()<1e-8:break
            chosen.append(int(deviation.argmax()));chosen.sort()
        # Regular samples also preserve downstream digital zoom and framing.
        if len(chosen)<80:
            chosen=sorted(set(chosen).union(np.linspace(0,len(arr)-1,80-len(chosen),dtype=int)))
        indices=np.array(chosen)
    keys={k:[[round(int(i)/fps,6),round(float(arr[i,j]),5)] for i in indices]
          for j,k in enumerate(('posX','posY','scale','camYaw','camPitch','camRoll'))}
    return dict(keys=keys,gaps=gaps,points=len(X),frames=len(arr),errorPx=round(float(np.median(errors)),3),
        width=W,height=H,camera=np.round(cams,6).tolist(),cloud=np.round(X,5).tolist(),origin=center.tolist(),focal=f)

def run(s):
    cv.setNumThreads(3);cv.setRNGSeed(12)
    if not (0<s['seconds']<=45.000001 and 6<=round(s['seconds']*s['fps'])<=1440):
        raise ValueError('Use entre 6 e 1.440 quadros por cena, até 45 segundos.')
    try:
        tracks,sz=observation(s['src'],s['start'],s['seconds'],s['fps'])
    except LostScene as loss:
        if not s.get('suggest'):raise
        fps=s['fps']
        end=s['start']+s['seconds']
        candidates=[(0,loss.frame-round(.25*fps)),(loss.frame+round(.65*fps),round(2.75*fps)),(loss.frame+round(.65*fps),round(1.5*fps))]
        for i,count in candidates:
            a=s['start']+i/fps
            count=min(count,round((end-a)*fps),round(4*fps))
            if count<max(6,round(.65*fps)):continue
            try:
                part=run({**s,'start':a,'seconds':count/fps,'suggest':False})
            except ValueError:continue
            return dict(suggestion=dict(offset=i/fps,seconds=count/fps,points=part['points'],errorPx=part['errorPx']),
                message=str(loss))
        raise
    return solve(tracks,sz,s['width'],s['height'],s['fps'],s['points'][0],s['focal'],s['size'])
