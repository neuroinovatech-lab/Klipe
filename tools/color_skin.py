"""Detect facial geometry in one downsampled RGB preview. No files or identifiers."""
import base64
import json
import math
from pathlib import Path
import sys

def detect(req):
    import numpy as np
    import mediapipe as mp
    w,h=req['width'],req['height']
    if not all(type(v) is int and 16<=v<=960 for v in (w,h)):
        raise ValueError('Invalid dimensions')
    rgb=np.frombuffer(base64.b64decode(req['rgb'],validate=True),dtype='uint8').reshape(h,w,3)
    with create_model() as model:
        return detect_rgb(model,rgb)


def create_model():
    import mediapipe as mp
    task=Path(__file__).resolve().parents[1]/'models/mediapipe/face_landmarker.task'
    vision=mp.tasks.vision
    opts=vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=task.read_bytes()),
        running_mode=vision.RunningMode.IMAGE,num_faces=5,min_face_detection_confidence=.55)
    return vision.FaceLandmarker.create_from_options(opts)


def detect_rgb(model,rgb):
    import mediapipe as mp
    import numpy as np
    h,w=rgb.shape[:2]
    result=model.detect(mp.Image(image_format=mp.ImageFormat.SRGB,data=rgb))
    out=[]
    for face in result.face_landmarks:
        pts=np.array([(p.x*w,p.y*h) for p in face])
        # Axes aligned with eyes. Estimate skin from cheeks and forehead, not lips.
        axis=pts[263]-pts[33]
        angle=math.atan2(axis[1],axis[0])
        c,s=math.cos(angle),math.sin(angle)
        axes=np.array([[c,s],[-s,c]])
        plane=pts[:468]@axes.T
        low,high=plane.min(0),plane.max(0)
        fw,fh=high-low
        if fw<20 or fh<24:continue
        samples=[]
        radius=max(1,round(fw*.043))
        for i in (50,280,101,330,118,347,151,108,337):
            u,v=np.rint(pts[i]).astype(int)
            if radius<=u<w-radius and radius<=v<h-radius:
                patch=rgb[v-radius:v+radius+1,u-radius:u+radius+1].reshape(-1,3)
                samples.append(np.median(patch,axis=0).astype(int).tolist())
        if len(samples)<3:continue
        width,height=fw*1.04,fh*1.24
        center=((low+high)/2-[0,fh*.094])@axes
        x,y=center
        if not (0<=x<w and 0<=y<h):continue
        protect=[]
        for a,b,top,bottom in [(33,133,159,145),(362,263,386,374),(61,291,0,17)]:
            mouth=a==61
            point=(plane[a]+plane[b])/2
            point[1]=(plane[top,1]+plane[bottom,1])/2
            u,v=(point-axes@center)*2/[width,height]
            rx=abs(plane[b,0]-plane[a,0])/width*1.13
            ry=max(abs(plane[bottom,1]-plane[top,1])/height*1.25,.143 if mouth else .085)
            protect.append([round(z,5) for z in (u,v,rx,ry)])
        out.append(dict(x=x*100/w,y=y*100/h,w=width*100/w,h=height*100/h,
                        angle=math.degrees(angle),samples=samples,protect=protect))
    return sorted(out,key=lambda f:f['w']*f['h'],reverse=True)

if __name__=='__main__':
    print(json.dumps(dict(faces=detect(json.load(sys.stdin))),allow_nan=False))
