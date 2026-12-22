"""Análise local, somente leitura. Cada linha em stdout corresponde a um plano."""
import json
import math
import sys
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from color_skin import create_model, detect_rgb

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from motioncore.camera_grade import framing

@lru_cache(maxsize=5)
def load_lut(path):
    with Path(path).open(encoding='utf-8-sig') as f:
        for line in f:
            if line.startswith('LUT_3D_SIZE '):
                size=int(line.split()[1])
                break
        else:
            raise ValueError('LUT')
        if not 2<=size<=129:
            raise ValueError('LUT')
        table=np.loadtxt(f,dtype=np.float32,max_rows=size**3)
        if not np.isfinite(table).all():
            raise ValueError('LUT')
        return np.clip(table.reshape((size,size,size,3)),0,1)


def transform(rgb,table):
    flat=rgb.reshape(-1,3)
    p=flat.astype(np.float32)*((len(table)-1)/255)
    low=np.minimum(p.astype(np.int32),len(table)-2)
    weight=p-low
    r,g,b=low.T
    out=np.zeros_like(p)
    for z in (0,1):
        for y in (0,1):
            for x in (0,1):
                w=np.prod(np.where([x,y,z],weight,1-weight),axis=1)
                out+=table[b+z,g+y,r+x]*w[:,None]
    return out.reshape(rgb.shape)*255


def analyze(cap,model,req,item):
    fps=req['fps']
    lo=math.ceil(item['start']*fps-1e-7)
    hi=math.ceil(item['end']*fps-1e-7)-1
    if hi<lo:
        return {'issue':'Trecho menor que um quadro'}
    frames=np.unique(np.linspace(lo,hi,min(hi-lo+1,1+math.ceil((hi-lo)*4/fps),480)).round().astype(int))
    if not cap.set(cv2.CAP_PROP_POS_FRAMES,lo):
        return {'issue':'Não foi possível posicionar o vídeo'}
    cur=lo
    track=[]
    w,h=req['width'],req['height']
    factor=720/max(w,h)
    size=(round(w*factor),round(h*factor))
    if min(size)<40:
        return {'issue':'Proporção de vídeo incompatível'}
    zones=[z for z in req['zooms'] if z['startSec']<item['end'] and z['endSec']>item['start']]
    if any(z.get('direction')!='framing' for z in zones):
        return {'issue':'Revisar zoom especial'}
    layers=[(load_lut(path),mix) for path,mix in item['luts']]
    prior=load_lut(item['previous']) if item.get('previous') else None
    for f in frames:
        while cur<int(f):
            if not cap.grab():return {'issue':'Falha de leitura'}
            cur+=1
        ok,frame=cap.read()
        cur+=1
        if not ok:return {'issue':'Quadro indisponível'}
        t=float(f)/fps
        rgb=cv2.cvtColor(cv2.resize(frame,size,interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2RGB)
        zoom=next((z for z in zones if z['startSec']<=t<z['endSec']),None)
        if zoom:
            scale,x,y=framing(zoom,t)
            dx=(1-scale)*size[0]*.5+x*size[0]/w
            dy=(1-scale)*size[1]*.5+y*size[1]/h
            rgb=cv2.warpAffine(rgb,np.float32([[scale,0,dx],[0,scale,dy]]),size,borderMode=cv2.BORDER_REPLICATE)
        # Detectar na imagem da câmera e medir as amostras já com LUT. A
        # amostra de tom sempre vem do vídeo sem realce artificial.
        faces=detect_rgb(model,rgb)
        if not faces:
            # Segundo passe para perfis e faces pequenas. A inversão é
            # desfeita também nas coordenadas relativas de olhos e boca.
            flipped=detect_rgb(model,cv2.flip(rgb,1))
            for q in flipped:
                q['x']=100-q['x']
                q['angle']=-q['angle']
                for z in q['protect']:z[0]*=-1
            faces=flipped
        if not faces and track:
            last=track[-1]
            rw,rh=size
            side=round(max(last['w']*rw,last['h']*rh)*.019)
            ox,oy=round(last['x']*.01*rw-side/2),round(last['y']*.01*rh-side/2)
            patch=cv2.warpAffine(rgb,np.float32([[1,0,-ox],[0,1,-oy]]),(side,side),borderMode=cv2.BORDER_REPLICATE)
            faces=detect_rgb(model,patch)
            for q in faces:
                q['x']=(100*ox+q['x']*side)/rw
                q['y']=(100*oy+q['y']*side)/rh
                q['w']*=side/rw
                q['h']*=side/rh
        if len(faces)>1:return {'issue':'Vários rostos. Escolha a pessoa.'}
        if not faces:continue
        face=faces[0]
        if layers:
            colors=np.array(face['samples'],dtype=np.float32)
            for i,(table,mix) in enumerate(layers):
                adjusted=transform(colors,table)
                if not i and prior is not None and item['fade']>0:
                    a=max(0,1-(t-item['start'])/item['fade'])**2
                    if a:adjusted+=a*(transform(colors,prior)-adjusted)
                colors+=mix*(adjusted-colors)
            face['samples']=np.rint(colors).astype(int).tolist()
        face['t']=round(max(0,t-item['start']),5)
        track.append(face)
    if not track:return {'issue':'Rosto não encontrado'}
    if len(track)<len(frames)*.9 or max([track[0]['t'],hi/fps-item['start']-track[-1]['t']]+
            [b['t']-a['t'] for a,b in zip(track,track[1:])])>.55:
        return {'issue':'O rosto saiu de vista'}
    for a,b in zip(track,track[1:]):
        if (math.hypot((a['x']-b['x'])/a['w'],(a['y']-b['y'])/a['h'])>.46
                or abs(a['angle']-b['angle'])>22 or abs(math.log(b['w']/a['w']))>.36):
            return {'issue':'Mudança brusca de posição'}
    anchor=track[len(track)//2]
    points=[]
    for f in track:
        scale=100*math.sqrt(f['w']*f['h']/(anchor['w']*anchor['h']))
        points.append(dict(t=f['t'],x=round(f['x'],3),y=round(f['y'],3),
                           angle=round(f['angle'],2),scale=round(scale,2)))
    # A inclinação e o tamanho já estão no tempo local deste plano.
    return dict(face=anchor,keys=points,short=hi-lo<5,samples=len(track))


def main():
    req=json.load(sys.stdin)
    cap=cv2.VideoCapture(req['source'],cv2.CAP_FFMPEG)
    try:
        if not cap.isOpened() or abs(cap.get(cv2.CAP_PROP_FPS)-req['fps'])>.02:
            raise ValueError('Fonte ou FPS incompatível')
        with create_model() as model:
            for i,item in enumerate(req['items']):
                try:
                    result=analyze(cap,model,req,item)
                except (OSError,ValueError,cv2.error):
                    result={'issue':'Confira a fonte e as LUTs'}
                print(json.dumps(dict(index=i,**result),allow_nan=False),flush=True)
    finally:
        cap.release()

if __name__=='__main__':
    main()
