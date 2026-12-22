"""Compositor de revisão de planos LLM. O mapa de arquivos é local e separado do plano."""
from motioncore.ffbin import ffmpeg as _ffmpeg
from motioncore.media_codec import h264 as _h264
from pathlib import Path
import argparse, json, os, subprocess, sys, time, queue, threading, tempfile, math
import numpy as np
from klipe_uhd import decode, probe

def read(f):
    return json.loads(Path(f).read_text(encoding='utf-8-sig'))

def build(story, recipe, sources):
    fps=probe(sources[recipe['voz']])[2]
    a,b=recipe['folga']
    assert 0<=a<=1 and 0<=b<=1
    start=max(0, round((story['start']-a)*fps));end=round((story['end']+b)*fps)
    assert 0<end-start<=60.1*fps and 1<=len(recipe['planos'])<=64
    pos=start;parts=[]
    for p in recipe['planos']:
        until=p.get('ate',end)
        assert type(until)==int and pos<until<=end and type(p['quadro'])==int and p['quadro']>=0
        path=sources[p['origem']]
        w,h,rate,_=probe(path)
        assert abs(w/h-16/9)<.005 and abs(rate-fps)<.0001 and w<=4096
        parts.append((pos,until,path,p['quadro'],sources[p['lut']] if p.get('lut') else None))
        pos=until
    assert pos==end
    for entries in ['titulos','zooms']:
        last=start/fps
        for t,u,*data in recipe[entries]:
            assert last<=t<u<=end/fps
            last=u
            if entries=='titulos':assert len(data)==2 and all(isinstance(s,str) and len(s)<=72 for s in data)
            else:assert len(data)==1 and 1<=data[0]<=3
    assert 0<=recipe['volume']<=2 and len(recipe['efeitos'])<=60
    for t,name,gain in recipe['efeitos']:
        assert start/fps<=t<end/fps and 0<=gain<=2 and name in sources
    return fps,start,end,parts

def mix(ff,recipe,src,start,duration,wav):
    cmd=[ff,'-nostdin','-loglevel','error','-ss',str(start),'-t',str(duration),'-i',src[recipe['voz']]]
    filters=['[0:a]aresample=48000,volume='+str(recipe['volume'])+',afade=t=in:d=0.012,afade=t=out:st='+str(duration-.065)+':d=0.065[a0]']
    for i,(t,name,gain) in enumerate(recipe['efeitos'],1):
        cmd+=['-t','5','-i',src[name]]
        filters.append(f'[{i}:a]aresample=48000,volume={gain},adelay={round((t-start)*48000)}S:all=1[a{i}]')
    n=len(filters)
    filters.append(''.join(f'[a{i}]' for i in range(n))+f'amix=inputs={n}:duration=first:normalize=0,alimiter=limit=0.88:latency=1[out]')
    # A short silent lead-in allows the audio device and display swap chain
    # to start before the first measured frame, without losing the attack.
    if wav.stem=='monitor':
        filters[-1]=filters[-1].replace('[out]',',adelay=500:all=1[out]')
    subprocess.run(cmd+['-filter_complex',';'.join(filters),'-map','[out]','-ac','2','-ar','48000',str(wav)],check=True)

def caption(ctx,txt,fonts):
    from PIL import Image,ImageDraw,ImageFont,ImageFilter
    im=Image.new('RGBA',(2200,500))
    mask=Image.new('L',im.size)
    rows=[]
    for line,name,size,y,col in zip(txt,['Montserrat-ExtraBold.ttf','SourceSerif4-BoldItalic.ttf'],[110,163],[180,301],['#fffefa','#ffba16']):
        if not line:continue
        try:
            font=ImageFont.truetype(str(fonts/name),size)
        except OSError:
            # Instalações novas não trazem as fontes particulares do editor.
            fallback = ('Times New Roman Bold Italic.ttf' if y==301 else 'Arial Bold.ttf')
            if sys.platform=='win32':fallback='timesbi.ttf' if y==301 else 'arialbd.ttf'
            if sys.platform=='darwin':fallback='/System/Library/Fonts/Supplemental/'+fallback
            try:font=ImageFont.truetype(fallback,size)
            except OSError:font=ImageFont.load_default(size=size)
        if font.getlength(line)>2050:
            size=max(1,int(size*2050/font.getlength(line)))
            font=font.font_variant(size=size) if isinstance(getattr(font,'path',None),(str,bytes)) else ImageFont.load_default(size=size)
        args=dict(xy=(1100,y),text=line,font=font,anchor='ms')
        ImageDraw.Draw(mask).text(**args,fill=190)
        rows.append((args,col))
    im.putalpha(mask.filter(ImageFilter.GaussianBlur(14)))
    for args,col in rows:ImageDraw.Draw(im).text(**args,fill=col)
    return ctx.texture(im.size,4,im.tobytes())

def gpu_health():
    if sys.platform=='darwin':return None,None
    try:
        data=subprocess.check_output(['nvidia-smi','--query-gpu=memory.free,utilization.gpu','--format=csv,noheader,nounits'],
            timeout=2,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),stderr=subprocess.DEVNULL)
        free,busy=data.splitlines()[0].split(b',')
        return int(free),int(busy) if busy.strip().isdigit() else None
    except (OSError,ValueError,IndexError,subprocess.SubprocessError):
        return None,None

def compose(recipe,src,built,wav,ff,out,fonts,cpu_decode=False,cpu_encode=False):
    import glfw as g,moderngl as gl
    fps,start,end,parts=built
    free,busy=gpu_health()
    tight=cpu_decode or (free is not None and free<1800) or (not out and busy is not None and busy>=96)
    use_gpu=not tight
    decoder=("VideoToolbox" if sys.platform=="darwin" else "NVDEC") if use_gpu else "CPU + OpenGL"
    if not g.init():raise RuntimeError('OpenGL indisponível')
    g.window_hint(g.CONTEXT_VERSION_MAJOR,3);g.window_hint(g.CONTEXT_VERSION_MINOR,3)
    g.window_hint(g.OPENGL_PROFILE,g.OPENGL_CORE_PROFILE);g.window_hint(g.OPENGL_FORWARD_COMPAT,1)
    if out:g.window_hint(g.VISIBLE,False)
    win=g.create_window(1280,720,'Klipe • Direção 4K | Preparando a montagem…',None,None)
    if not win:raise RuntimeError('Monitor indisponível')
    g.make_context_current(win);g.swap_interval(0)
    workers={};encoder=None;playing=False;audio_process=None
    try:
        ctx=gl.create_context()
        vertex="""#version 330
        out vec2 uv;
        void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);uv=p;}"""
        sh=ctx.program(vertex_shader=vertex,fragment_shader="""#version 330
        uniform usampler2D Y,UV,V;uniform bool planar;
        uniform sampler3D grade;
        uniform sampler2D title;
        uniform float zoom,n,alpha;
        uniform vec4 normYUV;
        in vec2 uv;out vec4 color;
        void main(){
          vec2 q=(uv-.5)/zoom+.5;
          float l=(float(texture(Y,q).r)-normYUV.x)/normYUV.y;
          vec2 chroma=vec2(texture(UV,q).rg);
          if(planar)chroma.g=float(texture(V,q).r);
          vec2 c=(chroma-normYUV.z)/normYUV.w;
          vec3 base=vec3(l+1.5748*c.y,l-.187324*c.x-.468124*c.y,l+1.8556*c.x);
          if(n>1.)base=texture(grade,(clamp(base,0.,1.)*(n-1.)+.5)/n).rgb;
          vec2 pt=(uv-vec2(.5,.756+(1.-alpha)*.012))*vec2(3840./2200.,2160./500.)+.5;
          if(alpha>0.&&all(greaterThanEqual(pt,vec2(0)))&&all(lessThan(pt,vec2(1)))){
             vec4 t=texture(title,pt);base=mix(base,t.rgb,t.a*alpha);
          }
          color=vec4(base,1.);
        }""")
        view=ctx.program(vertex_shader=vertex,fragment_shader="""#version 330
        uniform sampler2D result;in vec2 uv;out vec4 color;
        void main(){color=texture(result,vec2(uv.x,1.-uv.y));}""")
        sh['V']=5;sh['Y']=0;sh['UV']=1;sh['grade']=2;sh['title']=3;view['result']=4
        quad=ctx.vertex_array(sh,[]);show=ctx.vertex_array(view,[])
        ring=[ctx.framebuffer([ctx.texture((3840,2160),4)]) for _ in range(1 if out else (3 if tight else 6))]
        fb=ring[0]
        luts={None:ctx.texture3d((1,1,1),3,bytes(3))}
        for *_,path in parts:
            if path in luts:continue
            lines=Path(path).read_text().splitlines()
            n=int(next(s.split()[1] for s in lines if s.startswith('LUT_3D_SIZE')))
            assert 2<=n<=129
            data=np.loadtxt([s for s in lines if s.strip() and s.strip()[0] in '-.0123456789'],dtype='f4')
            assert data.shape==(n**3,3)
            luts[path]=ctx.texture3d((n,n,n),3,data.tobytes(),dtype='f4')
        titles=[(a,b,caption(ctx,txt,fonts)) for a,b,*txt in recipe['titulos']]
        blank=ctx.texture((1,1),4,bytes(4))
        if out:
            flags=_h264(18,'p3',exe=ff,width=3840,height=2160,cpu=cpu_encode)
            if flags[1]=='h264_nvenc':flags=['-c:v','h264_nvenc','-preset','p3','-rc','vbr','-cq','18','-b:v','0']
            encoder=subprocess.Popen([ff,'-hide_banner','-loglevel','error','-f','rawvideo','-pix_fmt','rgba','-s','3840x2160','-r',str(fps),'-i','pipe:0','-i',str(wav),'-vf','scale=out_color_matrix=bt709,format=yuv420p','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',*flags,'-c:a','aac','-b:a','192k','-movflags','+faststart','-n',out],stdin=subprocess.PIPE)
        elif sys.platform=='win32':import winsound
        fallback=set()
        # Short CPU rehearsals can retire the decoders after playback. Tearing
        # down a codec in the middle of a cut can stall the presentation clock.
        defer_close=tight and not out and len(parts)<=3
        def prepare(i):
            if i in workers or i>=len(parts):return
            a,b,path,offset,_=parts[i]
            q=queue.Queue(maxsize=8 if tight else 12);cancel=threading.Event()
            def frames():
                # Keep CPU fallback local to the failing source and only before its first frame.
                if use_gpu:
                    class Sink:
                        sent=0
                        def put(self,item,timeout):
                            if not self.sent and (item is None or isinstance(item,Exception)):return
                            q.put(item,timeout=timeout)
                            self.sent+=1
                    sink=Sink()
                    decode(path,offset/fps,sink,cancel,True)
                    if sink.sent or cancel.is_set():return
                fallback.add(i)
                decode(path,offset/fps,q,cancel,False,planar=True)
            th=threading.Thread(target=frames,daemon=True)
            workers[i]=(q,cancel,th);th.start()
        prepare(0);prepare(1)
        if tight and len(parts)>2 and parts[1][1]-parts[1][0]<fps*10:prepare(2)
        epoch=last=None;count=late=0;diffs=[];pool={};fmt=None;delays=[]
        def allocate(tag,f):
            small=tag[0] in ('nv12','yuv420p','yuvj420p')
            if tag not in pool:
                pool[tag]=[ctx.texture((p.width,p.height),1 if len(f.planes)==3 else i+1,dtype='u1' if small else 'u2') for i,p in enumerate(f.planes)]
                for tex in pool[tag]:tex.filter=(gl.NEAREST,gl.NEAREST)
            return pool[tag]
        # Compile both sampler paths before audio begins. Reuse textures across cuts.
        for q,_,_ in workers.values():
            until=time.perf_counter()+8
            while q.empty() and time.perf_counter()<until:g.wait_events_timeout(.008)
            with q.mutex:item=q.queue[0] if q.queue else None
            if not isinstance(item,tuple):continue
            _,f,_=item
            texs=allocate((f.format.name,f.width,f.height),f)
            for i,tex in enumerate(texs):tex.use((0,1,5)[i])
            sh['planar']=len(texs)==3
            if len(texs)==2:texs[0].use(5)
            blank.use(3);sh['zoom']=1.;sh['normYUV']=(16,219,128,224)
            for tex in luts.values():
                tex.use(2);sh['n']=tex.size[0];fb.use();quad.render(vertices=3)
            ctx.finish()
        if not out:
            fb.use();ctx.clear()
            ctx.screen.use()
            fb.color_attachments[0].use(4)
            show.render(vertices=3)
            ctx.finish()
            g.swap_buffers(win)
            for q,_,th in workers.values():
                until=time.perf_counter()+1.5
                while th.is_alive() and q.qsize()<min(5,q.maxsize) and time.perf_counter()<until:g.wait_events_timeout(.008)
        built_count=0;pending=[];lastTitle=-1
        def present():
            nonlocal epoch,last,late,count,playing,lastTitle,audio_process
            ready,scene,z=pending.pop(0)
            ctx.screen.use();ctx.clear();w,h=g.get_framebuffer_size(win);r=min(w/16,h/9)
            ctx.viewport=(int((w-16*r)/2),int((h-9*r)/2),int(16*r),int(9*r))
            if epoch is None:
                ctx.finish();g.swap_buffers(win);g.poll_events()
                epoch=time.perf_counter()+.5
                if sys.platform=='darwin':
                    audio_process=subprocess.Popen(['/usr/bin/afplay',str(wav)])
                elif sys.platform=='win32':
                    winsound.PlaySound(str(wav),winsound.SND_FILENAME|winsound.SND_ASYNC|winsound.SND_NODEFAULT)
                playing=True
            ready.color_attachments[0].use(4);show.render(vertices=3)
            target=epoch+count/fps
            ctx.finish()
            while (delay:=target-time.perf_counter())>.0007:
                g.poll_events()
                time.sleep(min(.008,delay-.0006))
            g.swap_buffers(win);now=time.perf_counter()
            if last:diffs.append(now-last)
            if now-target>1/fps:late+=1;delays.append(count)
            last=now;count+=1
            if scene!=lastTitle:
                g.set_window_title(win,f'Klipe • UHD 3840 × 2160 | {decoder} • Plano {scene+1}/{len(parts)} • Cor, zoom e títulos • Voz + efeitos | Esc sai')
                lastTitle=scene
        for j,(a,b,path,offset,lut) in enumerate(parts):
            prepare(j+1)
            q,cancel,thread=workers[j]
            for k in range(a,b):
                g.poll_events()
                if g.window_should_close(win) or g.get_key(win,g.KEY_ESCAPE):return {'complete':False,'frames':count}
                raw=q.get(timeout=12)
                if isinstance(raw,Exception):raise raw
                if raw is None:raise ValueError('Plano excede a fonte.')
                pts,f,full=raw
                if abs(pts*fps-offset-k+a)>.51:raise ValueError(f'Quadro fora de sequência em {k}')
                tag=(f.format.name,f.width,f.height)
                if fmt!=tag:
                    fmt=tag;small=fmt[0] in ('nv12','yuv420p','yuvj420p')
                    planar=len(f.planes)==3
                    sh['planar']=planar
                    textures=allocate(fmt,f)
                    if not planar:textures[0].use(5)
                for i,p in enumerate(f.planes):
                    size=p.width*(1 if planar else i+1)*(1 if small else 2)
                    buf=memoryview(p)
                    if p.line_size!=size:buf=np.frombuffer(buf,'u1').reshape(-1,p.line_size)[:p.height,:size].copy()
                    tex=textures[i];tex.write(buf,alignment=1);tex.use((0,1,5)[i])
                m=1 if small else (4 if planar else 256)
                sh['normYUV']=(0 if full else 16*m,(255 if small else (1023 if planar else 65472)) if full else 219*m,128*m,(255 if small else (1023 if planar else 65472)) if full else 224*m)
                luts[lut].use(2);sh['n']=luts[lut].size[0]
                t=k/fps;zoom=1
                for x,y,to in recipe['zooms']:
                    p=max(0,min(1,(t-x)/(y-x)));zoom+=(to-zoom)*p*p*(3-2*p)
                sh['zoom']=zoom;alpha=0;title=blank
                for x,y,tex in titles:
                    if x<=t<y:title=tex;alpha=1-(1-min(1,(t-x)*6,(y-t)*8))**3;break
                fb=ring[built_count%len(ring)]
                title.use(3);sh['alpha']=alpha;fb.use();quad.render(vertices=3)
                if out:encoder.stdin.write(fb.read(components=4))
                else:
                    pending.append((fb,j,zoom))
                    if len(pending)==len(ring):present()
                built_count+=1
            if not defer_close:
                cancel.set();del workers[j]
        while pending:present()
        if encoder:
            encoder.stdin.close()
            if encoder.wait():raise RuntimeError('Falha ao exportar.')
        elif last:time.sleep(max(0,epoch+count/fps-time.perf_counter()))
        if out:count=built_count
        return dict(complete=count==end-start,frames=count,freeMiB=free,decoder=decoder,cpuPlans=sorted(fallback),plans=len(parts),fps=fps,gpu=ctx.info['GL_RENDERER'],late=late if not out else None,delays=delays,
            gpuBusyStart=busy,displayFPS=round((count-1)/sum(diffs),3) if diffs else None,maxGapMs=round(1000*max(diffs),2) if diffs else None)
    finally:
        if playing and sys.platform=='win32':winsound.PlaySound(None,0)
        if audio_process and audio_process.poll() is None:
            audio_process.terminate()
            audio_process.wait(timeout=3)
        for _,cancel,_ in workers.values():cancel.set()
        for _,_,thread in workers.values():thread.join(timeout=2)
        if encoder and encoder.poll() is None:encoder.kill();encoder.wait()
        g.destroy_window(win);g.terminate()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--cpu-encode',action='store_true',help='Exporte em H.264 por software.')
    p.add_argument('--cpu-decode',action='store_true',help='Decodifique em CPU e mantenha a composição na GPU.')
    for name in ('project','plan','recipe','sources'):p.add_argument(name)
    p.add_argument('--export');p.add_argument('--root',type=Path,default=Path(__file__).resolve().parent)
    args=p.parse_args()
    if not __debug__:raise RuntimeError('Execute sem -O para validar a montagem.')
    checked=json.loads(subprocess.check_output(['node',str(args.root/'klipe-narrativa.cjs'),'validar',args.project,args.plan]))
    recipe=read(args.recipe);src=read(args.sources)
    if type(recipe['historia'])!=int or not 0<=recipe['historia']<len(checked):raise ValueError('História inválida')
    for f in src.values():
        if not Path(f).is_file():raise ValueError('Mídia local indisponível')
    built=build(checked[recipe['historia']],recipe,src)
    ff=_ffmpeg()
    with tempfile.TemporaryDirectory() as tmp:
        wav=Path(tmp)/('mix.wav' if args.export else 'monitor.wav')
        fps,a,b,_=built
        mix(ff,recipe,src,a/fps,(b-a)/fps,wav)
        print(json.dumps(compose(recipe,src,built,wav,ff,args.export,args.root/'public/fonts',args.cpu_decode,args.cpu_encode)))
