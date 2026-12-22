"""Temporal post-pass on 10-bit YUV masters. Keep planes, range and audio intact."""
from contextlib import ExitStack
from fractions import Fraction
import json,subprocess as sp,shutil,math
from pathlib import Path
import numpy as np
from motioncore.ffbin import ffmpeg,ffprobe

FRAG="""#version 330
uniform usampler2D signalFrame;
uniform usampler2D history;
uniform float amount;
uniform int H;
layout(location=0) out uint code;
float val(usampler2D image,ivec2 p){
    return float(texelFetch(image,p,0).r);
}
void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    float center=val(signalFrame,p);
    float old=val(history,p);
    float chroma=step(float(H),float(p.y));
    float delta=abs(center-old);
    float limit=mix(36.0,46.0,chroma)*(.48+.52*amount);
    // Neighbor motion acts as a veto. Packed chroma rows have half width.
    int span=textureSize(signalFrame,0).x/(1+int(chroma));
    float motion=delta;
    for(int i=-2;i<=2;i+=4){
        ivec2 q=p+ivec2(i,0);
        if(q.x>=0 && q.x<textureSize(signalFrame,0).x && q.x/span==p.x/span)
            motion=max(motion,abs(val(signalFrame,q)-val(history,q)));
    }
    float trust=1.0-smoothstep(.38*limit,limit,motion);
    float w=amount*mix(.64,.72,chroma)*trust;
    code=uint(round(mix(center,old,w)));
}
"""
VERT="""#version 330
void main(){
    gl_Position=vec4(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0,0,1);
}
"""
class Temporal:
    def __init__(self,w,h,amount):
        import moderngl as gl
        if w%2 or h%2 or not 0<=amount<=1:raise ValueError('Confira dimensões e intensidade.')
        self.w,self.h=w,h
        self.ctx=c=gl.create_standalone_context(require=330)
        self.renderer=c.info['GL_RENDERER']
        self.prog=p=c.program(vertex_shader=VERT,fragment_shader=FRAG)
        self.vao=c.vertex_array(p,[])
        self.textures=[c.texture((w,h*2),1,dtype='u2') for i in range(3)]
        for t in self.textures:t.filter=(gl.NEAREST,gl.NEAREST)
        self.fbos=[c.framebuffer([t]) for t in self.textures[1:]]
        self.i=0
        p['signalFrame']=0;p['history']=1;p['amount']=amount;p['H']=h
        self.last=None;self.cuts=0
    def frame(self,raw):
        sample=np.frombuffer(raw,dtype='<u2',count=self.w*self.h).reshape(self.h,self.w)[::16,::16].astype('f')
        reset=self.last is None or np.mean(np.abs(sample-self.last))>62
        self.last=sample
        if reset:
            self.cuts+=1
            self.textures[self.i+1].write(raw,alignment=1)
            return raw
        self.textures[0].write(raw,alignment=1)
        self.textures[0].use(0);self.textures[self.i+1].use(1)
        self.i=1-self.i
        fb=self.fbos[self.i]
        fb.use()
        self.vao.render(vertices=3)
        return fb.read(components=1,alignment=1,dtype='u2')
    def close(self):
        for item in [*self.fbos,*self.textures,self.vao,self.prog,self.ctx]:item.release()

def streams(path):
    return json.loads(sp.check_output([str(ffprobe()),'-v','error','-show_streams','-of','json',str(path)]))['streams']

def render(master,out,strength,at=None):
    if type(strength) is not int or not 1<=strength<=100:raise ValueError('Intensidade inválida.')
    v,a=streams(master)[:2]
    if v['pix_fmt']!='yuv422p10le' or v['codec_name']!='prores' or a['codec_name']!='pcm_s24le':
        raise ValueError('Use um master 422 HQ do Klipe.')
    w,h=v['width'],v['height']
    fps=Fraction(v['avg_frame_rate'])
    if abs(float(fps)-float(Fraction(v['r_frame_rate'])))>.001:raise ValueError('Use um master de taxa fixa.')
    count=int(v['nb_frames'])
    first=0
    if at is not None:
        if type(at) not in (float,int) or not math.isfinite(at) or at<0:raise ValueError('Tempo inválido.')
        n=min(count,round(4*fps))
        first=max(0,min(round(at*fps),count-n))
        count=n
    if shutil.disk_usage(Path(out).parent).free<2**30+count*w*h:raise ValueError('Espaço insuficiente para uma cópia ProRes.')
    common=[str(ffmpeg()),'-nostdin','-hide_banner','-loglevel','error','-n']
    source=['-ss',str(float(first/fps)),'-i',str(master)]
    dec=common+source+['-map','0:v:0','-frames:v',str(count),'-pix_fmt','yuv422p10le','-f','rawvideo','pipe:1']
    enc=common+['-f','rawvideo','-pixel_format','yuv422p10le','-video_size',f'{w}x{h}','-framerate',str(fps),'-i','pipe:0']+source+[
        '-map','0:v:0','-map','1:a:0','-c:a','pcm_s24le','-t',str(float(count/fps)),
        '-c:v','prores_ks','-profile:v','3','-pix_fmt','yuv422p10le','-threads','6']
    for k,opt in [('color_space','colorspace'),('color_primaries','color_primaries'),('color_transfer','color_trc'),('color_range','color_range')]:
        if v.get(k) not in (None,'unknown','unspecified'):enc+=['-'+opt,v[k]]
    try:
        with ExitStack() as stack:
            proc=Temporal(w,h,strength/100)
            stack.callback(proc.close)
            def launch(cmd,**kw):
                p=sp.Popen(cmd,**kw)
                def done():
                    if p.poll() is None:p.kill()
                    p.wait()
                    if p.stdout:p.stdout.close()
                    if p.stdin and not p.stdin.closed:p.stdin.close()
                stack.callback(done)
                return p
            reader=launch(dec,stdout=sp.PIPE)
            writer=launch(enc+[str(out)],stdin=sp.PIPE)
            for _ in range(count):
                raw=reader.stdout.read(w*h*4)
                if len(raw)!=w*h*4:raise ValueError('Quadro incompleto.')
                writer.stdin.write(proc.frame(raw))
            writer.stdin.close()
            if reader.wait(timeout=90) or writer.wait(timeout=180):raise ValueError('Erro na saída temporal.')
    except Exception as ex:
        raise ValueError('Falha na redução temporal. Verifique OpenGL 3.3, FFmpeg e espaço em disco.') from ex
    vo,ao=streams(out)[:2]
    if int(vo['nb_frames'])!=count or vo['pix_fmt']!=v['pix_fmt'] or ao['channels']!=a['channels'] or abs(float(ao['duration'])-count/float(fps))>.05:
        raise ValueError('A cópia temporal divergiu do master.')
    return dict(renderer=proc.renderer,strength=strength,frames=count,resets=proc.cuts,first=first)
