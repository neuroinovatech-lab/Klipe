"""GLB locais do Fusion. O contexto OpenGL vive numa thread própria, separado do Skia."""
import io
import json
import math
import struct
import sys
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
import skia
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / 'public' / 'modelos-glb'
GRAPHIC = ('panes', 'cards', 'shards', 'tiles')
MODELS = ('camera', 'serum', 'mic', 'phone', 'laptop', 'phones') + GRAPHIC
_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix='KlipeGLB')

VERT = """#version 330
in vec3 P,N;
in vec2 UV;
uniform mat3 R;
uniform float distanceZ, focal, time, focusZ;
uniform vec2 lensOffset;
uniform int motion;
out vec3 pt, normal;
out vec2 uv;
void main() {
    vec3 q=P;
    if(motion==1) q*=.82+.16*sin(time*2.1+P.z*.2);
    if(motion==2) q.z+=.12*sin(time*2.3+round(P.x*2.7)+round(P.y*2.7));
    pt=R*q;
    normal=R*N;
    uv=UV;
    float d=distanceZ-pt.z;
    gl_Position=vec4((pt.xy+lensOffset*(d/focusZ-1.))*focal, d*1.01-.5, d);
}
"""
FRAG = """#version 330
in vec3 pt,normal;
in vec2 uv;
out vec4 color;
uniform sampler2D base,orm,bump;
uniform float distanceZ, powerKey, ambient, edge, kelvin;
uniform vec3 keyDir, accent;
uniform bool graphic;
float sat(float x){return clamp(x,0.,1.);}
float spec(vec3 r,vec3 l,float sharp){return pow(sat(dot(r,normalize(l))),sharp);}
void main(){
    vec3 p=texture(base,uv).rgb;
    if(graphic) p=mix(p,p*accent,.55);
    vec3 rm=texture(orm,uv).rgb;
    vec3 n=normalize(normal);
    vec3 v=normalize(vec3(0,0,distanceZ)-pt);
    vec3 a=dFdx(pt),b=dFdy(pt);
    vec2 ta=dFdx(uv),tb=dFdy(uv);
    vec3 t=a*tb.y-b*ta.y;
    float det=ta.x*tb.y-ta.y*tb.x;
    vec3 m=texture(bump,uv).rgb*2.-1.;
    if(dot(t,t)>1e-16 && abs(det)>1e-12){
        t=normalize(t)*sign(det);
        n=normalize(n+.65*(m.x*t+m.y*sign(det)*cross(n,t)));
    }
    vec3 r=reflect(-v,n);
    vec3 light=mix(vec3(1.,.56,.28),vec3(1.),smoothstep(2400.,6200.,kelvin));
    light=mix(light,vec3(.56,.76,1.),smoothstep(6200.,10000.,kelvin));
    vec3 fillDir=normalize(vec3(-keyDir.x,.22,.47));
    vec3 cool=vec3(.69,.84,1.);
    float key=sat(dot(n,keyDir)), fill=sat(dot(n,fillDir));
    float rim=pow(1.-sat(dot(n,v)),3.);
    float rough=clamp(rm.g,.08,1.);
    float gloss=mix(175.,9.,rough);
    vec3 albedo=pow(p,vec3(2.2));
    vec3 f0=mix(vec3(.05),albedo,rm.b);
    vec3 fresnel=f0+(1.-f0)*pow(1.-sat(dot(n,v)),5.);
    vec3 c=albedo*((.49+.88*fill*cool)*ambient + key*powerKey*light);
    c+=light*(.07+fresnel*1.3)*powerKey*spec(r,keyDir,gloss);
    c+=cool*(.09+fresnel)*ambient*spec(r,fillDir,gloss*.42);
    c+=edge*(light*.49*spec(r,vec3(.7,.55,-1.),24.) + cool*.17*spec(r,vec3(-.7,.8,-.6),20.));
    c+=edge*rim*(.036+.28*key)*light;
    c*=mix(.68,1.,rm.r);
    color=vec4(pow(c/(1.+c*.68),vec3(1./2.2)),1.);
}
"""

def read_import(raw):
    if not 28<len(raw)<=20*1024**2:raise ValueError('Tamanho inválido')
    magic,ver,size,n,tag=struct.unpack_from('<4sIII4s',raw)
    if magic!=b'glTF' or ver!=2 or size!=len(raw) or tag!=b'JSON' or n>2000000:raise ValueError('Use GLB 2')
    doc=json.loads(raw[20:20+n])
    start=28+n
    if struct.unpack_from('<I4s',raw,start-8)!=(size-start,b'BIN\x00'):raise ValueError('Buffer inválido')
    if (doc.get('skins') or doc.get('animations') or doc.get('extensionsRequired')
            or len(doc['buffers'])!=1 or any('uri' in x for x in doc['buffers']+doc.get('images',[]))):
        raise ValueError('Use GLB estático com recursos internos, sem compressão')
    def ref(arr,i):
        if type(i)!=int or not 0<=i<len(arr):raise ValueError('Referência inválida')
        return arr[i]
    def view(i):
        bv=ref(doc['bufferViews'],i);offset=bv.get('byteOffset',0);length=bv['byteLength']
        if bv.get('buffer',0)!=0 or offset<0 or length<=0 or start+offset+length>size:raise ValueError('Buffer inválido')
        return memoryview(raw)[start+offset:start+offset+length]
    def attr(i,d):
        a=ref(doc['accessors'],i);v=a['bufferView'];count=a['count']
        dtype=np.dtype(({5121:'u1',5123:'<u2',5125:'<u4'} if d==1 else {5126:'<f4'})[a['componentType']])
        stride=doc['bufferViews'][v].get('byteStride',dtype.itemsize*d)
        if a.get('byteOffset',0)<0 or a.get('sparse') or a['type']!=['','SCALAR','VEC2','VEC3'][d] or stride<dtype.itemsize*d or stride>252 or not 0<count<=(1500000 if d==1 else 500000):raise ValueError('Atributo inválido')
        b=np.ndarray((count,d),dtype,view(v),a.get('byteOffset',0),strides=(stride,dtype.itemsize)).copy()
        if not np.isfinite(b).all():raise ValueError('Coordenada inválida')
        return b
    parts,materials,textures=[],{},{}
    vertices=indices=pixels=visits=0
    def part(prim,M):
        nonlocal vertices,indices
        if len(parts)>=64 or prim.get('mode',4)!=4 or prim.get('targets') or prim.get('extensions'):
            raise ValueError('Limite de 64 partes estáticas trianguladas')
        at=prim['attributes']
        p=attr(at['POSITION'],3)
        idx=attr(prim['indices'],1).flatten().astype('u4') if 'indices' in prim else np.arange(len(p),dtype='u4')
        if len(idx)%3 or idx.max()>=len(p):raise ValueError('Índices inválidos')
        if 'NORMAL' in at:norm=attr(at['NORMAL'],3)
        else:
            norm=np.zeros_like(p)
            a,b,c=idx.reshape(-1,3).T
            faces=np.cross(p[b]-p[a],p[c]-p[a])
            for j in (a,b,c):np.add.at(norm,j,faces)
            norm/=np.maximum(1e-10,np.linalg.norm(norm,axis=1)[:,None])
        uv=attr(at['TEXCOORD_0'],2) if 'TEXCOORD_0' in at else np.zeros((len(p),2))
        vertices+=len(p);indices+=len(idx)
        if vertices>500000 or indices>1500000:raise ValueError('Geometria acima do limite')
        p=p@M[:3,:3].T+M[:3,3]
        norm=norm@np.linalg.inv(M[:3,:3])
        norm/=np.maximum(1e-10,np.linalg.norm(norm,axis=1)[:,None])
        if not np.isfinite(p).all() or not np.isfinite(norm).all():raise ValueError('Transformação inválida')
        key=prim.get('material')
        if key not in materials:materials[key]=material({} if key is None else ref(doc['materials'],key))
        parts.append((np.hstack([p,norm,uv]).astype('f4'),idx,materials[key]))
    def material(mat):
        mr=mat.get('pbrMetallicRoughness',{})
        def tex(spec,factors):
            nonlocal pixels
            rgb=tuple(max(0,min(1,float(x))) for x in factors)
            if not spec:return Image.new('RGB',(2,2),tuple(round(x*255) for x in rgb))
            if spec.get('texCoord',0)!=0:raise ValueError('Use UV0')
            i=ref(doc['textures'],spec['index'])['source']
            key=(i,rgb)
            if key not in textures:
                data=ref(doc['images'],i)
                with Image.open(io.BytesIO(view(data['bufferView'])),formats=['PNG','JPEG']) as im:
                    pixels+=im.width*im.height
                    if max(im.size)>4096 or pixels>33554432:raise ValueError('Texturas acima do limite')
                    im.thumbnail((2048,2048))
                    textures[key]=im.convert('RGB').point([round(x*f) for f in rgb for x in range(256)])
            return textures[key]
        orm=mr.get('metallicRoughnessTexture')
        return [tex(mr.get('baseColorTexture'),mr.get('baseColorFactor',[1]*4)[:3]),
                tex(orm,[1,mr.get('roughnessFactor',1 if orm else .58),mr.get('metallicFactor',1 if orm else 0)]),
                tex(mat.get('normalTexture'),[1]*3 if mat.get('normalTexture') else [.5,.5,1])]
    def local(node):
        if 'matrix' in node:return np.array(node['matrix'],float).reshape(4,4).T
        q=np.array(node.get('rotation',[0,0,0,1]),float)
        if np.linalg.norm(q)<1e-8:raise ValueError('Rotação inválida')
        x,y,z,w=q/np.linalg.norm(q)
        M=np.eye(4)
        M[:3,:3]=np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],
                            [2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],
                            [2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])@np.diag(node.get('scale',[1]*3))
        M[:3,3]=node.get('translation',[0]*3)
        return M
    nodes=doc.get('nodes') or [dict(mesh=i) for i in range(len(doc['meshes']))]
    def walk(i,parent,path):
        nonlocal visits
        visits+=1
        if i in path or len(path)>48 or visits>512:raise ValueError('Hierarquia inválida')
        node=ref(nodes,i)
        M=parent@local(node)
        if not np.isfinite(M).all() or np.max(np.abs(M))>1e10:raise ValueError('Matriz inválida')
        if 'mesh' in node:
            for prim in ref(doc['meshes'],node['mesh'])['primitives']:part(prim,M)
        for j in node.get('children',[]):walk(j,M,path+(i,))
    if doc.get('scenes'):roots=ref(doc['scenes'],doc.get('scene',0))['nodes']
    else:
        children={j for n in nodes for j in n.get('children',[])}
        roots=[i for i in range(len(nodes)) if i not in children]
    for i in roots:walk(i,np.eye(4),())
    if not parts:raise ValueError('Cena vazia')
    pos=[v[:,:3] for v,_,_ in parts]
    origin=(np.min([v.min(0) for v in pos],0)+np.max([v.max(0) for v in pos],0))*.5
    for v in pos:v-=origin
    radius=max(np.linalg.norm(v,axis=1).max() for v in pos)
    if not np.isfinite(radius) or radius<1e-10:raise ValueError('Malha vazia')
    for v in pos:v*=1.10/radius
    return parts

if __name__=='__main__':
    read_import(sys.stdin.buffer.read(20*1024**2+1))


def load_mesh(model):
    import re
    if re.fullmatch('local-[0-9a-f]{64}',model):
        return read_import((ROOT/'importados'/(model+'.glb')).read_bytes())
    # Somente o catálogo distribuído, GLB 2 estático, uma malha e texturas embutidas.
    if model not in MODELS:
        raise ValueError('Modelo fora do catálogo')
    raw=(ROOT/(model+'.glb')).read_bytes()
    magic,version,size,count,tag=struct.unpack_from('<4sIII4s',raw)
    if (magic,version,size,tag)!=(b'glTF',2,len(raw),b'JSON'):
        raise ValueError('GLB inválido')
    data=json.loads(raw[20:20+count])
    start=28+count
    def view(i):
        bv=data['bufferViews'][i]
        pos=start+bv.get('byteOffset',0)
        if bv.get('buffer',0)!=0 or pos<start or pos+bv['byteLength']>size:
            raise ValueError('Buffer inválido')
        return memoryview(raw)[pos:pos+bv['byteLength']]
    def attr(i):
        a=data['accessors'][i]
        dtype={5123:'<u2',5125:'<u4',5126:'<f4'}[a['componentType']]
        dim={'VEC3':3,'VEC2':2,'SCALAR':1}[a['type']]
        return np.frombuffer(view(a['bufferView']),dtype,a['count']*dim,a.get('byteOffset',0)).reshape(-1,dim)
    prim=data['meshes'][0]['primitives'][0]
    p,n,uv=[attr(prim['attributes'][name]) for name in ('POSITION','NORMAL','TEXCOORD_0')]
    idx=attr(prim['indices']).astype('u4')
    if idx.max()>=len(p) or len(n)!=len(p) or len(uv)!=len(p):
        raise ValueError('Índices inválidos')
    p=p-(p.max(0)+p.min(0))*.5
    p*=1.10/np.linalg.norm(p,axis=1).max()
    mat=data['materials'][prim['material']]
    mr=mat['pbrMetallicRoughness']
    def image(ref):
        img=data['images'][data['textures'][ref['index']]['source']]
        return Image.open(io.BytesIO(view(img['bufferView']))).convert('RGB')
    textures=[image(ref) for ref in (mr['baseColorTexture'],mr['metallicRoughnessTexture'],mat['normalTexture'])]
    return np.hstack([p,n,uv]).astype('f4'),idx,textures

class Studio:
    def __init__(self):
        import moderngl as gl
        ctx=self.ctx=gl.create_standalone_context(**({'backend':'egl'} if sys.platform=='linux' else {}))
        self.program=ctx.program(vertex_shader=VERT,fragment_shader=FRAG)
        self.models={}
        self.targets={}
        ctx.enable(gl.DEPTH_TEST)
        for i,name in enumerate(['base','orm','bump']):
            self.program[name]=i

    def mesh(self,model):
        if model not in self.models:
            loaded=load_mesh(model)
            ctx=self.ctx
            batch,cache,resources=[],{},[]
            try:
                for p,idx,images in loaded if isinstance(loaded,list) else [loaded]:
                    vertices=ctx.buffer(p);resources.append(vertices)
                    indices=ctx.buffer(idx);resources.append(indices)
                    vao=ctx.vertex_array(self.program,[(vertices,'3f 3f 2f','P','N','UV')],indices)
                    resources.append(vao)
                    maps=[]
                    for img in images:
                        if id(img) not in cache:
                            tex=ctx.texture(img.size,3,img.tobytes())
                            resources.append(tex)
                            tex.build_mipmaps()
                            cache[id(img)]=tex
                        maps.append(cache[id(img)])
                    batch.append((vao,maps))
            except Exception:
                for resource in reversed(resources):resource.release()
                raise
            if len(self.models)>=8:
                _,old=self.models.pop(next(iter(self.models)))
                for resource in reversed(old):resource.release()
            self.models[model]=(batch,resources)
        return self.models[model][0]

    def frame(self,model,size,rot,params):
        ctx=self.ctx
        if size not in self.targets:
            samples=4 if ctx.max_samples>=4 else 0
            fb=ctx.simple_framebuffer((size,size),components=4,samples=samples)
            self.targets[size]=(fb,ctx.simple_framebuffer((size,size),components=4) if samples else fb)
        fb,result=self.targets[size]
        batch=self.mesh(model)
        for k,v in params.items():
            self.program[k]=v
        if 'focusZ' not in params:self.program['focusZ']=params['distanceZ']
        if 'lensOffset' not in params:self.program['lensOffset']=(0.,0.)
        self.program['R'].write(rot.T.astype('f4').tobytes())
        fb.use()
        fb.clear(0,0,0,0,depth=1.)
        for vao,maps in batch:
            for i,tex in enumerate(maps):tex.use(i)
            vao.render()
        if fb is not result:
            ctx.copy_framebuffer(result,fb)
        return result.read(components=4)

@lru_cache(maxsize=1)
def studio():
    return Studio()

def frame(model,size,rot,params):
    if not params['motion']:params['time']=0.
    return _cached(model,size,rot.tobytes(),tuple(params.items()))

@lru_cache(maxsize=8)
def _cached(model,size,matrix,params):
    return studio().frame(model,size,np.frombuffer(matrix,dtype='f8').reshape(3,3),dict(params))

def draw(c,title,t,col,w,h):
    from .fusion import value
    graph=title.fusion or {}
    def v(k,d,lo,hi):
        return value(graph,k,t,d,lo,hi)
    model=title.opcoes['klipeVolume']['model']
    yaw=v('camYaw',22,-360,360)+t*v('camSpin',0,-180,180)
    x,y,z,a,b=map(math.radians,[v('camPitch',10,-90,90),yaw,v('camRoll',0,-180,180),
                              v('keyAz',42,-180,180),v('keyEl',38,-90,90)])
    C,S=math.cos,math.sin
    rot=np.array([[C(z),-S(z),0],[S(z),C(z),0],[0,0,1]]) @ np.array([[1,0,0],[0,C(x),-S(x)],[0,S(x),C(x)]]) @ np.array([[C(y),0,S(y)],[0,1,0],[-S(y),0,C(y)]])
    dist=v('camDist',7,3,14)
    focal=v('camLens',50,18,120)/9
    # Ampliar o retângulo de composição junto com a lente evita recortar a silhueta.
    pad=max(1.,1.14*focal/math.sqrt(dist*dist-1.21))
    params=dict(distanceZ=dist,focal=focal/pad,powerKey=v('keyPower',1.8,0,5),
                ambient=v('lightFill',.9,0,3),edge=v('lightRim',.7,0,3),kelvin=v('lightTemp',4800,2400,10000),
                keyDir=(S(a)*C(b),S(b),C(a)*C(b)),graphic=model in GRAPHIC,
                accent=tuple(n/255 for n in bytes.fromhex(col)),time=t,motion={'shards':1,'tiles':2}.get(model,0))
    size=1152 if min(w,h)>1440 or pad>1.6 else 640
    if getattr(title,'_proxy',False):size=384 if size==640 else 640
    aperture=v('camAperture',0,0,1)
    if not aperture:
        raw=_worker.submit(frame,model,size,rot,params).result()
        rgba=np.frombuffer(raw,dtype='u1').reshape(size,size,4)[::-1].copy()
    else:
        # Integrate a thin lens over the aperture. Geometry is reprojected and
        # depth-tested for each ray, including newly visible background edges.
        params['focusZ']=dist-v('camFocus',0,-1,1)
        count=5 if getattr(title,'_proxy',False) else 13
        acc=np.zeros((size,size,4),dtype='f4')
        for i in range(count):
            r=aperture*.35*math.sqrt((i+.5)/count)
            angle=2.39996323*i
            params['lensOffset']=(r*C(angle),r*S(angle))
            raw=_worker.submit(frame,model,size,rot,params).result()
            acc+=np.frombuffer(raw,dtype='u1').reshape(size,size,4)[::-1]
        rgba=np.rint(acc/count).astype('u1')
    image=skia.Image.fromarray(rgba,colorType=skia.ColorType.kRGBA_8888_ColorType,alphaType=skia.AlphaType.kPremul_AlphaType)
    side=(548 if title.text else 606)*pad
    c.drawImageRect(image,skia.Rect.MakeXYWH(-side/2,-side/2,side,side),skia.SamplingOptions(skia.FilterMode.kLinear))
