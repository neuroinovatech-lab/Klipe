"""Klipe Color. Filtro OpenCL por quadro, antes da composição de títulos."""
import ctypes as ct
import json
import math
import subprocess as sp
import tempfile
from fractions import Fraction
from itertools import chain
from pathlib import Path

import numpy as np
from tools.estudio.gpu_win import Engine, cl, check, device, ref, size
from .ffbin import ffprobe
from .camera_grade import windows, groups_of_nodes, _fine_cube, number, lut_directory

KERNEL = b"""
float3 lut(global const float4 *data, int n, float3 x){
    float3 p=clamp(x,0.f,1.f)*(n-1.f);
    int3 a=min(convert_int3(p),(int3)(n-2));
    float3 f=p-convert_float3(a);
    global const float4 *q=data+a.x+n*(a.y+n*a.z);
    int s=n*n;
    float4 low=mix(mix(q[0],q[1],f.x),mix(q[n],q[n+1],f.x),f.y);
    float4 high=mix(mix(q[s],q[s+1],f.x),mix(q[s+n],q[s+n+1],f.x),f.y);
    return mix(low,high,f.z).xyz;
}
kernel void grade(global uchar *rgb, global const float4 *data, constant float *p){
    int i=get_global_id(0), N=W*H;
    float2 uv=(float2)((i%W+.5f)/W,(i/W+.5f)/H);
    float3 x=convert_float3((uchar3)(rgb[i+2*N],rgb[i],rgb[i+N]))/255.f;
    float3 base=x;
    float light=p[15];
    for(int j=0;j<13;j++,p+=28){
        if(p[1]<2)break;
        if(p[10]==0)base=x=clamp(x,0.f,1.f);
        float k=p[2];
        if(p[3]>0){
            float2 d=uv-(float2)(p[4],p[5]);
            float c=cos(p[14]),s=sin(p[14]);
            float2 xy=(float2)(c*d.x+s*d.y*H/W,c*d.y-s*d.x*W/H)/(float2)(p[6],p[7]);
            float2 q=fabs(xy);
            float dist=p[3]==1?length(q):(p[3]==2?max(q.x,q.y):1.f+2.f*d.y);
            float alpha=clamp((1.f-dist)/p[8]+.5f,0.f,1.f);
            k*=p[9]>0?1.f-alpha:alpha;
            if(p[3]==1)for(int z=16;z<28&&p[z+2]>0;z+=4){
                float2 t=(xy-(float2)(p[z],p[z+1]))/(float2)(p[z+2],p[z+3]);
                k*=clamp((length(t)-.55f)*1.6f,0.f,1.f);
            }
        }
        if(k>0){
            float3 y=lut(data+(int)p[0],(int)p[1],base);
            if(p[13]>0)y=mix(y,lut(data+(int)p[11],(int)p[12],base),p[13]);
            // Keep gbrp quantization between stages.
            x+=floor(mix(base,floor(y*255.f)/255.f,k)*255.f+.001f)/255.f-base;
        }
    }
    uchar3 c=convert_uchar3_sat_rte(clamp(x,0.f,1.f)*light*255.f);
    rgb[i]=c.y;rgb[i+N]=c.z;rgb[i+2*N]=c.x;
}
"""


class Processor(Engine):
    def __init__(self,w,h,tables):
        self.objects=[]
        try:
            gpu=device()
            self.ctx=self._create('Context',None,1,ref(gpu),None,None)
            self.queue=self._create('CommandQueue',self.ctx,gpu,ct.c_ulonglong(0))
            prog=self._create('ProgramWithSource',self.ctx,1,ref(ct.c_char_p(KERNEL)),None)
            check(cl.clBuildProgram(prog,1,ref(gpu),f'-DW={w} -DH={h}'.encode(),None,None))
            self.kernel=self._create('Kernel',prog,b'grade')
            self.dims=(size*1)(w*h)
            self.out=ct.create_string_buffer(w*h*3)
            self.rgb,cube,self.params=[
                self._create('Buffer',self.ctx,ct.c_ulonglong(1),size(n),None)
                for n in (len(self.out),tables.nbytes,13*28*4)]
            self.write(cube,tables.tobytes())
            for i,v in enumerate((self.rgb,cube,self.params)):
                check(cl.clSetKernelArg(self.kernel,i,size(ct.sizeof(v)),ref(v)))
        except Exception:
            self.close()
            raise

    def apply(self,frame,params):
        self.write(self.rgb,frame)
        self.write(self.params,params.tobytes())
        check(cl.clEnqueueNDRangeKernel(self.queue,self.kernel,1,None,self.dims,None,0,None,None))
        check(cl.clEnqueueReadBuffer(self.queue,self.rgb,1,size(0),size(len(frame)),self.out,0,None,None))
        return self.out


def prepare(cfg,public,rate):
    cache,tables,spans={},[],[]
    def add(path):
        path=path.resolve()
        if path in cache:
            return cache[path]
        start=sum(len(t) for t in tables)
        with path.open(encoding='utf-8-sig') as f:
            n=None
            for line in f:
                fields=line.partition('#')[0].split()
                if not fields or fields[0]=='TITLE':
                    continue
                if fields[0]=='LUT_3D_SIZE':
                    n=int(fields[1])
                elif fields[0] in ('DOMAIN_MIN','DOMAIN_MAX'):
                    expected=0 if fields[0]=='DOMAIN_MIN' else 1
                    if len(fields)!=4 or any(float(v)!=expected for v in fields[1:]):
                        raise ValueError('LUT com domínio especial')
                elif fields[0].startswith('LUT_1D'):
                    raise ValueError('LUT com domínio especial')
                else:
                    break
            else:
                raise ValueError('LUT sem dados')
            if n is None:
                raise ValueError('LUT sem dimensão')
            if not 2<=n<=129 or start+n**3>8000000:
                raise ValueError('Pilha grande para o cache de GPU')
            a=np.loadtxt(chain((line,),f),dtype=np.float32,max_rows=n**3)
            if a.shape!=(n**3,3) or not np.isfinite(a).all():
                raise ValueError('Tabela inválida')
            tables.append(np.pad(a,((0,0),(0,1))))
            cache[path]=(start,n)
            return start,n

    fine={}
    for a,b,c in windows(cfg['videoClips']):
        start=math.ceil(a*rate-1e-7)
        end=math.ceil(b*rate-1e-7)
        fade=min(end-start-1,round(number(c.get('blackFadeSec'))*rate))
        length=round(number(c.get('lutFadeSec'))*rate)
        previous=None
        steps=[]
        layers=c.get('lutLayers')
        if layers is None:
            layers=[dict(key=c.get('cameraLut'),mix=c.get('lutMix',100))]
        for stage,v in enumerate(layers):
            key=v.get('key')
            mix=max(0,min(1,number(v.get('mix'),100)/100))
            if not key or not mix or v.get('enabled') is False:
                continue
            base=lut_directory(public,cfg,key)
            path=(base/(key+'.cube')).resolve()
            if path.parent!=base.resolve() or not path.is_relative_to(public.resolve()):
                raise ValueError('LUT fora do projeto')
            if not stage and length>0 and c.get('lutFrom'):
                prev=c['lutFrom']
                root=lut_directory(public,cfg,prev)
                # grade_filters já validou o nome, a pasta e o arquivo.
                previous=add(root/(prev+'.cube'))
            steps.append((*add(path),mix,{},[],False))
        for stage,branches in groups_of_nodes(c):
            parallel=False
            for node in branches:
                token=json.dumps(node,sort_keys=True)
                if token not in fine:
                    fine[token]=_fine_cube(node)
                if fine[token]:
                    file,m=fine[token]
                    steps.append((*add(file),1,m,node.get('keys'),parallel))
                    parallel=True
        rows=np.zeros((13,28),np.float32)
        tracks=[]
        for i,(idx,n,mix,m,keys,parallel) in enumerate(steps):
            rows[i,10]=parallel
            rows[i,:3]=idx,n,mix
            if m:
                rows[i,3:10]=(m['shape'],m['x']/100,m['y']/100,m['w']/200,m['h']/200,
                              max(.0001,m['soft']/100),int(m['invert']))
                for z,region in enumerate(m.get('protect',[])):
                    rows[i,16+z*4:20+z*4]=region
                rows[i,14]=math.radians(m.get('angle',0))
                rows[i,6:8]*=m.get('scale',100)/100
                if keys:
                    tracks.append((i,np.array([
                        [k['t'],k['x']/100,k['y']/100,m['w']*k.get('scale',m['scale'])/20000,
                         m['h']*k.get('scale',m['scale'])/20000,math.radians(k.get('angle',m['angle']))]
                        for k in keys])))
        rows[0,15]=1
        if previous:
            rows[0,11:13]=previous
        spans.append((start,end,c['startSec'],rows,tracks,length if previous else 0,fade))
    if not tables:
        raise ValueError('Sem ajustes ativos')
    return np.concatenate(tables),iter(spans)


def update_masks(rows,tracks,t):
    for slot,keys in tracks:
        for axis,col in enumerate((4,5,6,7,14),1):
            rows[slot,col]=np.interp(t,keys[:,0],keys[:,axis])


def render(cmd,source,cfg,public,plan,script,graph,index,compact,log):
    ff=cmd[0]
    probe=ffprobe()
    stream=json.loads(sp.check_output([probe,'-v','error','-select_streams','v:0','-show_entries',
        'stream=avg_frame_rate,r_frame_rate,start_time,pix_fmt','-of','json',str(source)],timeout=15))['streams'][0]
    rate=Fraction(stream['avg_frame_rate'])
    if (rate!=Fraction(stream['r_frame_rate']) or abs(float(rate)-cfg['fps'])>.0001
            or float(stream['start_time'])!=0 or stream['pix_fmt'] not in ('yuv420p','yuv422p10le','yuv420p10le','yuv422p','yuv444p')):
        raise ValueError('Fonte com temporização ou formato especial')
    w,h=int(cfg.get('width',1920)),int(cfg.get('height',1080))
    tables,spans=prepare(cfg,public,float(rate))
    if not graph.startswith(plan['prefix']):
        raise ValueError('Grafo incompatível')
    graph=f'[{index}:v]format=yuv420p'+graph[len(plan['prefix']):]
    script.write_text(graph,encoding='utf-8')
    sink=cmd.copy()
    sink[sink.index('-/filter_complex'):sink.index('-/filter_complex')]=[
        '-f','rawvideo','-pixel_format','gbrp','-video_size',f'{w}x{h}','-framerate',str(rate),'-i','pipe:0']
    sink,wd=compact(sink) if len(sp.list2cmdline(sink))>29000 else (sink,None)
    decode=[ff,'-nostdin','-v','error','-i',str(source),'-an','-vf',plan['vf'],
            '-fps_mode','passthrough','-pix_fmt','gbrp','-f','rawvideo','pipe:1']
    engine=Processor(w,h,tables)
    log(f'Klipe Color | OpenCL NVIDIA | {w}x{h} | {rate} fps')
    procs=[]
    try:
        with tempfile.TemporaryFile() as err, tempfile.TemporaryDirectory(prefix='klipe-vf-') as tmp:
            if len(sp.list2cmdline(decode))>28000:
                # FFmpeg le o filtro de entrada do disco, inclusive em projetos
                # com centenas de movimentos que excedem a linha do Windows.
                vf=Path(tmp)/'video.ffgraph'
                vf.write_text(plan['vf'],encoding='utf-8')
                j=decode.index('-vf')
                decode[j:j+2]=['-/filter:v',str(vf)]
            dst=sp.Popen(sink,cwd=wd,stdin=sp.PIPE,stderr=err)
            procs.append(dst)
            src=sp.Popen(decode,stdout=sp.PIPE,stderr=err)
            procs.append(src)
            span=next(spans,None)
            i=0
            try:
                while True:
                    frame=src.stdout.read(w*h*3)
                    if not frame:
                        if src.wait():
                            raise RuntimeError('Erro de leitura')
                        break
                    if len(frame)!=w*h*3:
                        raise RuntimeError('Quadro incompleto')
                    while span and i>=span[1]:
                        span=next(spans,None)
                    if span and i>=span[0]:
                        start,end,origin,rows,tracks,length,fade=span
                        if length:
                            rows[0,13]=max(0,1-(i-start)/length)**2
                        if fade>0:
                            rows[0,15]=min(1,(end-1-i)/fade)
                        update_masks(rows,tracks,float(i/rate)-origin)
                        frame=engine.apply(frame,rows)
                    dst.stdin.write(frame)
                    i+=1
                dst.stdin.close()
            except BrokenPipeError:
                pass
            if dst.wait() or not i:
                err.seek(0)
                raise RuntimeError(err.read().decode(errors='replace')[-300:])
            log(f'Klipe Color | {i} quadros enviados')
            return sp.CompletedProcess(sink,0)
    finally:
        for p in procs:
            if p.poll() is None:
                p.kill()
            p.wait()
            for pipe in (p.stdin,p.stdout):
                if pipe:
                    pipe.close()
        engine.close()
