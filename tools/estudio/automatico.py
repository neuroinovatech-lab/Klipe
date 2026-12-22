"""Tratamento local de uma fonte importada. O editor continua dono da timeline."""
import sys, json, subprocess as sp, shutil, tempfile, re, os
from pathlib import Path
from fractions import Fraction
import numpy as np

WINDOWS = sys.platform == "win32"
if WINDOWS:
    import gpu_win
import processar as studio
from processar import FF, PROBE, HERE, streams

def progress(n, text):
    print(json.dumps(dict(progress=n, message=text)), flush=True)

def limit(v,a,b):
    return float(max(a,min(b,v)))

def metric(im):
    # Rec.709 codificado. Neutros e tons de pele precisam de amostras suficientes.
    r,g,b=im.transpose(2,0,1)
    y=r*.2126+g*.7152+b*.0722
    dr,db=r-g,g-b
    mx=im.max(2); c=mx-im.min(2)
    skin=(dr>5)&(dr<71)&(db>-3)&(db<52)&(abs(dr-1.35*db)<32)&(y>50)&(y<214)
    skin[:9]=False;skin[72:]=False;skin[:,:33]=False;skin[:,127:]=False
    valid=skin.sum()>125
    neutral=(c<18)&(y>65)&(y<225)
    wb=np.median(im[neutral],axis=0) if neutral.sum()>145 else np.ones(3)*128
    wb=(wb.mean()-wb)/np.maximum(wb,35)
    lo,mid,hi=np.percentile(y,[4,50,98.8])
    sat=c/np.maximum(mx,34)
    # Compare a pele iluminada e a família de azuis somente se existirem nos dois ângulos.
    skinRGB=blueRGB=np.zeros(3)
    if valid:
        low,high=np.percentile(y[skin],[66,96])
        samples=im[skin&(y>=low)&(y<=high)]
        if len(samples)>30:skinRGB=np.median(samples,axis=0)
    blue=(b-g>5)&(b-r>1)&(r-g<18)&(y>37)&(y<165)&(b-r<88)
    blue[45:]=False
    if blue.sum()>650:blueRGB=np.median(im[blue],axis=0)
    return [lo,mid,hi,np.mean(sat),np.median(y[skin]) if valid else 0,
            np.median(dr[skin]) if valid else 0,np.median(db[skin]) if valid else 0,*wb,*skinRGB,*blueRGB]

def grain(file,duration):
    # Janelas de luminância em tamanho real. Descarte bordas na estimativa do ruído.
    vals=[]
    for t in [duration*.23,duration*.68]:
        data=sp.check_output([FF,'-nostdin','-v','error','-ss',str(t),'-i',str(file),
               '-map','0:v:0','-vf','crop=160:144','-frames:v','1','-pix_fmt','gray','-f','rawvideo','-'])
        if len(data)!=160*144:continue
        a=np.frombuffer(data,'u1').reshape(144,160).astype('f')
        z=a[1:-1,1:-1]
        ld=a[1:-1,:-2];rd=a[1:-1,2:];u=a[:-2,1:-1];d=a[2:,1:-1]
        e=abs(ld-rd)+abs(u-d)
        flat=e<=np.percentile(e,45)
        vals.append((np.median(abs(z-(ld+rd+u+d)*.25)[flat]),np.percentile(e,90)))
    return np.mean(vals,0) if vals else (1.,16.)

def scan(file,fps,total):
    # Detecta cortes em todos os quadros. A receita permanece fixa dentro do plano.
    cmd=[FF,'-nostdin','-v','error','-xerror','-i',str(file),'-map','0:v:0','-an',
         '-vf','scale=160:90:flags=fast_bilinear','-pix_fmt','rgb24','-fps_mode','passthrough','-f','rawvideo','-']
    scenes=[]; prev=None; n=0;prev_sample=None; horizon=max(1,round(float(fps)*.40))
    stable=True; corners=None; drift=0
    with sp.Popen(cmd,stdout=sp.PIPE) as dec:
        try:
            while True:
                chunk=dec.stdout.read(43200)
                if not chunk:break
                im=np.frombuffer(chunk,'u1').reshape(90,160,3).astype('f')
                small=im.reshape(15,6,20,8,3).mean((1,3))
                edge=np.concatenate((small[:6,:4],small[:6,-4:]),axis=1)
                if corners is None:corners=edge
                drift=drift+1 if np.mean(abs(edge-corners))>18 else 0
                if drift>horizon:stable=False
                cut=prev is None
                if prev is not None:
                    delta=np.mean(abs(small-prev),axis=2)
                    cut=(delta.mean()>25 and (delta>18).mean()>.46) or ((delta>12).mean()>.70 and delta.mean()>15)
                if cut:
                    if scenes: scenes[-1][1]=n
                    scenes.append([n,n+1,[]]);prev_sample=None
                if prev_sample is None or n-prev_sample>=horizon:
                    scenes[-1][2].append(metric(im))
                    prev_sample=n
                n+=1;prev=small
                if n%max(90,total//20)==0:progress(min(23,2+int(n*21/max(total,1))),'Medindo luz, cor e cortes')
        finally:
            if dec.poll() is None and sys.exc_info()[0] is not None:dec.kill()
        if dec.wait()!=0 or n==0:raise ValueError('A decodificação falhou. Confira o arquivo original.')
    scenes[-1][1]=n
    return [(a,b,np.median(samples,axis=0)) for a,b,samples in scenes],stable

def recipe(m,ref,noise,detail,hdr):
    lo,mid,hi,sat,skin,red,yellow=m[:7]
    wb=m[7:10];blue_shift=np.zeros(3);tint_skin=0.
    wb=np.clip(np.array(wb)*.42,-.033,.033)
    lift=limit((107-mid)*.22,-10,12)
    if skin:lift=limit((152-skin)*.25+lift*.35,-10,15)
    shadows=limit((16-lo)*.22,-3,3.5)
    light=limit((hi-216)*.24,0,10)
    contrast=limit((205-hi+lo)*.18,-4,13)
    saturation=limit(1+(.32-sat)*.14,.95,1.04)
    face=limit((155-skin)*.18,0,7) if skin else 0
    if ref and abs(mid-ref[0])<68:
        # Aproxima a exposição apenas em ambientes comparáveis. Evita neutralizar luz colorida.
        lift=limit(lift+.21*limit(ref[0]-mid,-30,30),-13,18)
        saturation=limit(saturation+.16*limit(ref[1]-sat,-.20,.20),.93,1.07)
        if skin and ref[2] and abs(ref[2]-skin)<54:
            face=limit((ref[2]-skin-lift)*.54+2,-6,11)
            tint=limit((ref[3]-red)-(ref[4]-yellow),-12,12)*.00075
            wb+=np.array([tint,-tint,tint])
    if ref and len(ref)>=11 and not hdr and ref[5]>0 and m[10]>0:
        a=np.array(ref[5:8]);delta=a-m[10:13]
        if max(abs(delta))<55 and abs(ref[3]-red)<18 and abs(ref[4]-yellow)<16:
            face=limit((np.dot(delta,[.2126,.7152,.0722])-lift)*.85,-10,19)
            tint_skin=limit((delta[0]-delta[1])*.78,-6,7)
            # A cor de referência só é aproximada onde há azul registrado.
            if ref[8]>0 and m[13]>0 and abs(ref[10]-m[15])<46:
                blue_shift=np.clip((np.array(ref[8:11])-m[13:16]-lift)*.96,-48,28)
    if hdr:lift,shadows,light,contrast,saturation,face,wb=0,0,2,0,1,0,np.zeros(3)
    nr=limit(.24+.26*noise,.24,.92)
    sharp=limit(.40-.004*detail-.06*noise,.13,.34)
    return [0,lift,shadows,light,contrast,saturation,face,nr,sharp,*wb,*blue_shift,tint_skin]

def timeline(file):
    import av
    with av.open(str(file)) as f:
        stream=f.streams.video[0]
        tb=stream.time_base
        pts=sorted((p.pts,p.duration or 0) for p in f.demux(stream) if p.pts is not None and not p.is_discard)
    return tb,pts

def restore_times(file,src,out,count):
    # VideoToolbox sem quadros B. Restitua os tempos da câmera inclusive para VFR.
    import av
    tb,pts=timeline(file)
    if len(pts)!=count or not pts or abs(float(pts[0][0]*tb))>.001:
        raise ValueError('Tempo inicial ou número de quadros incompatível. Fonte original preservada.')
    with av.open(str(src)) as dec,av.open(str(out),'w') as enc:
        st=enc.add_stream_from_template(dec.streams.video[0]);st.time_base=tb
        k=0
        for p in dec.demux(video=0):
            if p.pts is None:continue
            tm,duration=pts[k]
            if k+1<count:duration=pts[k+1][0]-tm
            if duration<=0 and k:duration=tm-pts[k-1][0]
            p.time_base=tb;p.pts=p.dts=tm;p.duration=duration;p.stream=st;enc.mux(p)
            k+=1
        if k!=count:raise ValueError('Falha ao conferir os quadros da câmera.')

def process(file,out,v,fps,shots,settings,h264,hdr):
    w,h=v['width'],v['height']
    rot=int(next((d['rotation'] for d in v.get('side_data_list',[]) if 'rotation'in d),0))
    if abs(rot)%180==90:w,h=h,w
    ratio=v.get('sample_aspect_ratio','1:1')
    sar=Fraction(ratio.replace(':','/')) if ratio not in ('N/A','0:1') else Fraction(1)
    if abs(rot)%180==90:sar=1/sar
    count=shots[-1][1]
    bitrate=round(max(30,59*w*h/8294400*max(float(fps)/30,1)))
    if shutil.disk_usage(out.parent).free<bitrate*1e6*count/float(fps)*3.3/8+130e6:
        raise ValueError('Espaço insuficiente para a cópia tratada. O original foi preservado.')
    with tempfile.TemporaryDirectory(dir=out.parent,prefix='.planos-') as tmp:
        wd=Path(tmp)
        with (wd/'base.bin').open('wb') as f:
            for (a,b,_),pars in zip(shots,settings):
                buf=np.asarray(pars,dtype='<f4')
                buf[0]=1;f.write(buf.tobytes());buf[0]=0
                for i in range(a+1,b,4096):f.write(buf.tobytes()*min(4096,b-i))
        if not WINDOWS:
            (wd/'grade.metal').write_text(f'#define W {w}\n#define H {h}\n#define HDR {hdr}\n'+(HERE/'base.metal').read_text())
            sp.run(['/usr/bin/clang','-O3','-fobjc-arc',f'-DWIDTH={w}',f'-DHEIGHT={h}','-DDEPTH=10',
                 str(HERE/'base.m'),'-framework','Foundation','-framework','Metal','-o','engine'],cwd=tmp,check=True)
            codec=(['-c:v','h264_videotoolbox','-pix_fmt','nv12','-profile:v','high'] if h264 else
                   ['-c:v','hevc_videotoolbox','-profile:v','main10','-tag:v','hvc1'])
        else:
            codec = gpu_win.codec(h264)
        tags=['-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709']
        vf='scale=iw:ih:in_range=auto:out_range=tv:out_color_matrix='+('bt2020' if hdr else 'bt709')+',format=p010le'
        enc=wd/'cor.mp4';timed=wd/'tempo.mp4'
        commands=[[FF,'-nostdin','-v','error','-xerror','-i',str(file),'-map','0:v:0','-an','-vf',vf,'-fps_mode','passthrough','-f','rawvideo','-'],
                  ['./engine'],
                  [FF,'-nostdin','-v','error','-progress','pipe:1','-nostats','-f','rawvideo','-s',f'{w}x{h}','-pix_fmt','p010le','-framerate',str(fps),'-i','-',
                   *codec,'-bf','0','-b:v',f'{bitrate}M',*tags,str(enc)]]
        if not WINDOWS:
            procs=[]
            try:
                for cmd in commands:
                    prev=procs[-1].stdout if procs else None
                    procs.append(sp.Popen(cmd,cwd=wd,stdin=prev,stdout=sp.PIPE))
                    if prev:prev.close()
                for l in procs[-1].stdout:
                    if l.startswith(b'frame='):progress(26+int(65*int(l[6:])/count),'Tratando os planos e preservando a textura')
                if any(p.wait()!=0 for p in reversed(procs)):raise ValueError('Falha durante o tratamento local. Confira a compatibilidade do vídeo.')
            finally:
                for p in procs:
                    if p.poll() is None:p.kill()
                    p.wait()
        else:
            gpu_win.natural(w,h,hdr,commands[0],commands[2],count,wd,progress)
        progress(93,'Conferindo tempos, cores e áudio')
        restore_times(file,enc,timed,count)
        bsf=('h264_metadata' if h264 else 'hevc_metadata')+'=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'
        bsf+=f':sample_aspect_ratio={sar.numerator}/{sar.denominator}'
        sp.run([FF,'-nostdin','-v','error','-i',str(timed),'-i',str(file),'-map','0:v:0','-map','1:a?','-c','copy','-bsf:v',bsf,
            *tags,'-aspect',str(float(sar*w/h)),'-tag:v','avc1' if h264 else 'hvc1','-movflags','+faststart+write_colr',str(out)],check=True)
        z=streams(out)[0]
        if (z['width'],z['height'])!=(w,h) or abs(float(Fraction(z.get('sample_aspect_ratio','1:1').replace(':','/'))/sar)-1)>.0001:raise ValueError('A resolução não foi preservada.')

def check(file,out):
    old,new=streams(file),streams(out)
    def audio(ss):
        return [(s.get('codec_name'),s.get('sample_rate'),s.get('channels'),s.get('nb_frames')) for s in ss if s['codec_type']=='audio']
    a,pa=timeline(file);b,pb=timeline(out)
    if len(pa)!=len(pb) or any(abs(i[0]*a-j[0]*b)>.0002 for i,j in zip(pa,pb)):
        raise ValueError('Tempos de vídeo divergentes. A câmera original foi mantida.')
    if audio(old)!=audio(new) or any(new[0].get(k)!='bt709' for k in ('color_transfer','color_space','color_primaries')):
        raise ValueError('Não foi possível preservar o áudio ou validar a cor.')
    for x,y in zip([s for s in old if s['codec_type']=='audio'],[s for s in new if s['codec_type']=='audio']):
        if abs(float(x.get('start_time',0))-float(y.get('start_time',0)))>.002:
            raise ValueError('O áudio saiu de sincronia. Mantida a fonte original.')

def main(file,out,opts):
    progress(1,'Identificando o sinal da câmera')
    src=streams(file);v=next(s for s in src if s['codec_type']=='video')
    meta=json.dumps([v.get('tags',{}),v.get('side_data_list',[]),opts.get('name','')],ensure_ascii=False)
    gamma=v.get('color_transfer','unknown')
    if re.search(r's[ _-]?cinetone',meta,re.I):
        raise ValueError('S-Cinetone identificado. Confirme o perfil antes de tratar a imagem.')
    if re.search(r'(?:[scvdn][ _-]?log[23]?|log[-_ ]?[23]|apple[ _-]?log|cineon|log316|log100|(?:^|[^a-z])(?:f|bmd|arri)?log(?:[^a-z]|$))',meta,re.I) or gamma in ('log100','log316'):
        raise ValueError('Possível gravação Log. Confirme a curva e o espaço de cor antes de aplicar uma conversão.')
    hdr={'arib-std-b67':1,'smpte2084':2}.get(gamma,0)
    if 'DOVI' in meta or hdr and (v.get('color_primaries')!='bt2020' or v.get('color_space')!='bt2020nc' or 'DOVI' in meta):
        raise ValueError('HDR sem transformação confirmada. Confira o perfil e a saída.')
    if not hdr and (v.get('color_primaries','unknown') not in ('bt709','unknown','unspecified','smpte170m','bt470bg') or gamma not in ('bt709','unknown','unspecified','smpte170m','iec61966-2-1')):
        raise ValueError('Perfil de câmera incerto. Confirme a conversão antes do tratamento.')
    if v['width']%2 or v['height']%2 or min(v['width'],v['height'])<160 or 'yuva' in v['pix_fmt'] or v['pix_fmt'].startswith(('rgba','bgra','argb','gbrap')):
        raise ValueError('Proporção, transparência ou tamanho requerem conferência. Fonte original mantida.')
    fps=Fraction(v['avg_frame_rate']) if v.get('avg_frame_rate','0/0')!='0/0' else Fraction(v['r_frame_rate'])
    if not 1<=fps<=240:raise ValueError('Taxa de quadros não reconhecida.')
    shots,stable=scan(file,fps,int(v.get('nb_frames',0) or 0))
    count=shots[-1][1]
    noise,detail=grain(file,count/float(fps))
    h264=opts.get('h264',False);isStudio=False
    if stable and not hdr and len(shots)==1:
        try:
            nominal=Fraction(v["r_frame_rate"])
            studio.metadata(file,nominal);studio.reference(file)
            scale,times=timeline(file)
            isStudio=len(times)==count and all(abs(t*scale-i/nominal)<.0002 for i,(t,_) in enumerate(times))
        except ValueError:pass
    ref=opts.get('anchor')
    if not ref and opts.get('referenceFile'):
        try:
            sample=sp.check_output([FF,'-v','error','-nostdin','-i',opts['referenceFile'],'-map','0:v:0','-frames:v','1',
                '-vf','scale=160:90','-pix_fmt','rgb24','-f','rawvideo','-'],timeout=25)
            if len(sample)==43200:
                m=metric(np.frombuffer(sample,'u1').reshape(90,160,3).astype('f'))
                ref=[float(m[i]) for i in [1,3,4,5,6,10,11,12,13,14,15]]
        except (OSError,sp.SubprocessError):pass
    has_ref=bool(ref)
    if not isinstance(ref,list) or len(ref) not in (5,11):ref=None
    label='Estúdio azul e âmbar' if isStudio else 'Natural'
    if isStudio:
        progress(25,'Estúdio compatível · protegendo pele e luzes')
        try:studio.render(file,out,h264,nominal)
        except ValueError as exc:
            if 'Mudança de plano' not in str(exc):raise
            isStudio=False;label='Natural'
    if not isStudio:
        pars=[]
        for a,b,m in shots:
            p=recipe(m,ref,noise,detail,hdr);pars.append(p)
            if ref is None:ref=[m[1]+p[1],m[3]*p[5],m[4]+p[1]+p[6] if m[4] else 0,m[5],m[6],*np.where(m[10:13]>0,m[10:13]+p[1]+p[6],0),*np.where(m[13:16]>0,m[13:16]+p[1],0)]
        progress(25,'Harmonizando as câmeras')
        process(file,out,v,fps,shots,pars,h264,hdr)
    check(file,out)
    # Use uma amostra da própria saída como referência para outras câmeras.
    a,b,m=max(shots,key=lambda t:t[1]-t[0])
    raw=sp.check_output([FF,'-nostdin','-v','error','-ss',str((a+b)*.5/float(fps)),'-i',str(out),
        '-vf','scale=160:90','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
    if len(raw)==43200:m=metric(np.frombuffer(raw,'u1').reshape(90,160,3).astype('f'))
    signal=('HLG → Rec.709' if hdr==1 else 'PQ → Rec.709' if hdr==2 else 'SDR presumido' if gamma=='unknown' else 'SDR · '+gamma)
    if gamma=='bt709' and any(v.get(k,'unknown') in ('unknown','unspecified') for k in ('color_space','color_primaries')):
        signal+=' · matriz ou primárias presumidas'
    print(json.dumps(dict(result=dict(profile=label,signal=signal,shots=len(shots),frames=count,
        noise=round(float(noise),2),reference=has_ref and not isStudio,
        anchor=[round(float(m[i]),3) for i in [1,3,4,5,6,10,11,12,13,14,15]]))),flush=True)

if __name__=='__main__':
    try:main(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve(),json.loads(sys.argv[3]))
    except ValueError as exc:sys.exit(str(exc))
    except Exception as exc:
        print(str(exc)[:300],file=sys.stderr)
        sys.exit('O formato de vídeo ou áudio precisa de revisão. Mantida a câmera original.')
