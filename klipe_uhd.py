"""Monitor de fonte do Klipe. Independe de proxies, efeitos e da timeline."""
import argparse,json,math,queue,threading,time,sys
from pathlib import Path

def probe(path):
    import av
    with av.open(path) as c:
        s=c.streams.video[0]
        return s.width,s.height,float(s.average_rate),s.codec_context.name

def decode(path,at,out,stop,gpu,planar=False):
    import av
    def send(item):
        while not stop.is_set():
            try:out.put(item,timeout=.1);return
            except queue.Full:pass
    try:
        if gpu:
            from av.codec.hwaccel import HWAccel
        with av.open(path,hwaccel=HWAccel(device_type='videotoolbox' if sys.platform=='darwin' else 'cuda',allow_software_fallback=False) if gpu else None) as c:
            stream=c.streams.video[0]
            if not gpu:
                stream.thread_type='AUTO'
                stream.thread_count=8
            offset=stream.start_time or 0
            if at:c.seek(int(at/stream.time_base)+offset,stream=stream)
            for f in c.decode(stream):
                if stop.is_set():return
                if f.pts is None:continue
                pts=float((f.pts-offset)*stream.time_base)
                if pts<at-.00001:continue
                full=f.color_range==2 or f.format.name.startswith('yuvj')
                if f.format.name not in ('p210le','p010le','nv12') and not (planar and f.format.name in ('yuv422p10le','yuv420p10le','yuv420p','yuvj420p')):
                    f=f.reformat(format='p210le')
                send((pts,f,full))
    except Exception as exc:send(exc)
    finally:send(None)

def play(path,at=0,seconds=None,automatic=False):
    import glfw as g,moderngl as gl,numpy as np
    w,h,fps,codec=probe(path)
    if not (0<w<=8192 and 0<h<=8192 and 0<fps<=240):raise ValueError('Fonte inválida.')
    if not g.init():raise RuntimeError('OpenGL indisponível')
    g.window_hint(g.CONTEXT_VERSION_MAJOR,3);g.window_hint(g.CONTEXT_VERSION_MINOR,3)
    g.window_hint(g.OPENGL_PROFILE,g.OPENGL_CORE_PROFILE);g.window_hint(g.OPENGL_FORWARD_COMPAT,1)
    win=g.create_window(min(1280,w),min(720,h),'Klipe • Monitor de fonte',None,None)
    if not win:g.terminate();raise RuntimeError('Monitor indisponível')
    g.make_context_current(win);g.swap_interval(0)
    stop=threading.Event()
    try:
        ctx=gl.create_context()
        sh=ctx.program(vertex_shader="""#version 330
        out vec2 uv;
        void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
        gl_Position=vec4(p*2.-1.,0.,1.);uv=vec2(p.x,1.-p.y);}""",
        fragment_shader="""#version 330
        uniform usampler2D Y,UV;uniform vec4 normYUV; in vec2 uv;out vec4 color;
        void main(){ivec2 px=clamp(ivec2(uv*textureSize(Y,0)),ivec2(0),textureSize(Y,0)-1);
        float l=(float(texelFetch(Y,px,0).r)-normYUV.x)/normYUV.y;
        vec2 c=(vec2(texture(UV,uv).rg)-normYUV.z)/normYUV.w;
        color=vec4(l+1.5748*c.y,l-.187324*c.x-.468124*c.y,l+1.8556*c.x,1.);}""")
        sh['Y']=0;sh['UV']=1
        quad=ctx.vertex_array(sh,[])
        textures=[];fmt=None;generation=[];gpu=True
        def start(t):
            nonlocal stop
            stop.set()
            stop=threading.Event()
            q=queue.Queue(maxsize=16)
            th=threading.Thread(target=decode,args=(path,t,q,stop,gpu),daemon=True)
            th.start()
            generation[:]=[th]
            return q
        q=start(at)
        prev=set();paused=False;pts=at;count=late=lost=0;worst=0;epoch=None;last=None
        delays=[]
        while not g.window_should_close(win):
            g.poll_events()
            keys={k for k in (g.KEY_SPACE,g.KEY_ESCAPE,g.KEY_LEFT,g.KEY_RIGHT) if g.get_key(win,k)==g.PRESS}
            press=keys-prev;prev=keys
            if g.KEY_ESCAPE in keys:break
            if g.KEY_SPACE in press:
                paused=not paused
                if paused:pausedAt=time.perf_counter()
                elif epoch is not None:
                    pause_length=time.perf_counter()-pausedAt
                    epoch+=pause_length
                    if last is not None:last+=pause_length
            if press.intersection((g.KEY_LEFT,g.KEY_RIGHT)) and not automatic:
                at=max(0,pts+(5 if g.KEY_RIGHT in press else -5))
                q=start(at);epoch=None;paused=False;count=late=lost=0;worst=0;last=None
                delays.clear()
            if paused:time.sleep(.01);continue
            try:item=q.get(timeout=.04)
            except queue.Empty:continue
            if item is None:break
            if isinstance(item,Exception):
                if gpu and not count:
                    gpu=False;q=start(at);continue
                raise item
            t,f,full=item
            if epoch is not None and seconds and t-first>=seconds-.00001:break
            if (f.width,f.height)!=(w,h):raise ValueError('A resolução mudou no vídeo.')
            if f.format.name!=fmt:
                for tex in textures:tex.release()
                fmt=f.format.name;small=fmt=='nv12'
                textures=[ctx.texture((p.width,p.height),i+1,dtype='u1' if small else 'u2') for i,p in enumerate(f.planes)]
                for i,tex in enumerate(textures):
                    tex.filter=(gl.NEAREST,gl.NEAREST);tex.use(i)
            for i,p in enumerate(f.planes):
                size=p.width*(i+1)*(1 if small else 2)
                raw=memoryview(p)
                if p.line_size!=size:raw=np.frombuffer(raw,'u1').reshape(-1,p.line_size)[:p.height,:size].copy()
                textures[i].write(raw,alignment=1)
            m=1 if small else 256
            sh['normYUV']=(0 if full else 16*m,(255 if small else 65472) if full else 219*m,128*m,(255 if full else 224)*m)
            x,y=g.get_framebuffer_size(win)
            r=min(x/w,y/h);vw,vh=round(w*r),round(h*r)
            ctx.clear();ctx.viewport=((x-vw)//2,(y-vh)//2,vw,vh)
            quad.render(vertices=3)
            if epoch is None:
                ctx.finish()
                # Warm the swap chain with a clear buffer before the first image.
                ctx.clear()
                g.swap_buffers(win);g.poll_events()
                ctx.clear();quad.render(vertices=3)
                until=time.perf_counter()+2
                while q.qsize()<12 and generation[0].is_alive() and time.perf_counter()<until:g.wait_events_timeout(.01)
                first=t;epoch=time.perf_counter()+.1
            if count%24==0:
                g.set_window_title(win,f'Klipe | {w} × {h} • {codec} • {"NVDEC" if gpu else "CPU"} | {t:.2f} s | {count+1} quadros • {late} atrasados | Fonte sem áudio • Espaço pausa • ← → 5s • Esc')
            ctx.finish()
            target=epoch+t-first
            while (delay:=target-time.perf_counter())>.0007:
                g.poll_events()
                time.sleep(min(delay-.0006,.008))
                if g.window_should_close(win):break
            g.swap_buffers(win)
            now=time.perf_counter()
            if last is not None:
                lost+=max(0,round((t-pts)*fps)-1)
                worst=max(worst,now-last)
            last=now;pts=t;count+=1
            if now-target>1/fps:
                late+=1
                if len(delays)<50:delays.append([count,round((now-target)*1000,2),q.qsize()])
        if not count:raise ValueError('Trecho sem quadros.')
        return dict(width=w,height=h,codec=codec,format=fmt,decoder=('VideoToolbox' if sys.platform=='darwin' else 'NVDEC') if gpu else 'CPU',renderer=ctx.info['GL_RENDERER'],
                    fps=fps,displayFPS=round((count-1)/max(.001,last-epoch),3),frames=count,
                    first=first,last=pts,late=late,missing=lost,maxGapMs=round(1000*worst,2),delays=delays,
                    complete=bool(seconds and count>=math.floor(seconds*fps) and pts-first>=seconds-1.1/fps))
    finally:
        stop.set()
        if 'generation' in locals() and generation:generation[0].join(timeout=3)
        g.destroy_window(win);g.terminate()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('file',nargs='?');p.add_argument('--start',type=float,default=0);p.add_argument('--seconds',type=float)
    a=p.parse_args()
    if not a.file:
        import tkinter as tk
        from tkinter import filedialog
        root=tk.Tk();root.withdraw();root.attributes('-topmost',True)
        a.file=filedialog.askopenfilename(parent=root,title='Klipe • Escolher original para monitor de fonte',filetypes=[('Vídeos','*.mp4 *.MP4 *.mov *.MOV *.mkv *.mxf *.webm *.avi *.m4v')])
        root.destroy()
        if not a.file:sys.exit(0)
    if not Path(a.file).is_file():sys.exit(2)
    print(json.dumps(play(a.file,a.start,a.seconds,bool(a.seconds))))
