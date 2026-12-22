"""Estúdio azul e âmbar. Processa o vídeo local sem escrever o projeto."""
import json
import os
import re
import shutil
import subprocess as sp
import sys
import tempfile
from fractions import Fraction
from pathlib import Path

import numpy as np

WINDOWS = sys.platform == "win32"
if WINDOWS:
    import gpu_win

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from motioncore.ffbin import ffmpeg, ffprobe
FF, PROBE = ffmpeg(), ffprobe()
MINI = 480 * 270 * 3


def emit(progress, message):
    print(json.dumps(dict(progress=progress, message=message)), flush=True)


def streams(file):
    data = sp.check_output([PROBE, '-v', 'error', '-show_streams', '-of', 'json', str(file)])
    return json.loads(data)['streams']


def metadata(file, measured_fps=None):
    if not WINDOWS and sys.platform != 'darwin':
        raise ValueError('Use Metal no Mac ou OpenCL e NVENC no Windows.')
    source = streams(file)
    v = next((s for s in source if s['codec_type'] == 'video'), None)
    if not v:
        raise ValueError('Escolha a fonte de vídeo da faixa principal.')
    meta = json.dumps([v.get('tags', {}),v.get('side_data_list', []),Path(file).name])
    if re.search(r'[scvdn][ _-]?log[23]?|apple[ _-]?log|cineon|s[ _-]?cinetone|DOVI',meta,re.I):
        raise ValueError('Confirme o perfil de câmera antes de usar o estúdio Rec.709.')
    w, h = v['width'], v['height']
    if (w*9 != h*16 or w%2 or h%2 or not 720 <= h <= 2160 or
            any(side.get('rotation', 0) for side in v.get('side_data_list', [])) or
            v.get('sample_aspect_ratio','1:1') not in ('1:1','N/A')):
        raise ValueError('Use um vídeo horizontal 16:9 entre 720p e 4K, sem rotação.')
    if (any(v.get(key, 'unknown') not in ('bt709', 'unknown', 'unspecified')
            for key in ('color_transfer','color_primaries','color_space'))
            or v.get('color_range') == 'pc' or v['pix_fmt'] not in
            ('yuv420p','yuv420p10le','yuv422p','yuv422p10le','nv12','p010le')):
        raise ValueError('Use uma fonte SDR Rec.709 de faixa limitada em 8 ou 10 bits.')
    fps = measured_fps or Fraction(v['avg_frame_rate'])
    if (not 1 <= fps <= 120 or Fraction(v['r_frame_rate']) != fps
            or abs(float(v.get('start_time', 0))) > 0.001):
        raise ValueError('Use uma fonte com taxa de quadros constante e início em zero.')
    count = int(v.get('nb_frames', 0)) or round(float(v.get('duration', 0))*float(fps))
    if count < 12:
        raise ValueError('A fonte precisa de pelo menos 12 quadros e duração conhecida.')
    return w,h,fps,count,10 if '10' in v['pix_fmt'] else 8,source


def box(v,n):
    for j in (0,1):
        pad=[(0,0)]*3
        pad[j]=(n+1,n)
        z=np.pad(v,pad,mode='edge').cumsum(j,dtype='float32')
        v=(z.take(range(2*n+1,v.shape[j]+2*n+1),j)-z.take(range(v.shape[j]),j))/(2*n+1)
    return v


def detect(base):
    # Mesma grade em todos os tamanhos. Inverte apenas o lado das janelas.
    def light(region):
        r,g,b=region.transpose(2,0,1)
        blue=np.mean((b-r>17)&(b-g>19)&(b>62))
        gold=np.mean((r-b>30)&(r>123)&(g>b))
        return blue,gold
    left, right = light(base[5:100,:98]),light(base[5:100,382:])
    r,g,b=base[42:145,198:280].transpose(2,0,1)
    center=np.mean((r-b>21)&(r-g>8)&(r>60))
    if center>.20:
        if left[0]>.25 and right[1]>.14 and left[0]>right[0]+.12:
            return False
        if right[0]>.25 and left[1]>.14 and right[0]>left[0]+.12:
            return True
    raise ValueError('A abertura não combina com o perfil. Procure pessoa central, fundo azul e luz quente do outro lado.')


def mini_cmd(file):
    return [FF,'-nostdin','-v','error','-i',str(file),'-map','0:v:0',
            '-vf','scale=480:270','-pix_fmt','rgb24','-fps_mode','passthrough','-f','rawvideo']


def reference(file):
    first=sp.check_output(mini_cmd(file)+['-frames:v','12','-'])
    if len(first)!=12*MINI:
        raise ValueError('Não foi possível analisar os primeiros 12 quadros.')
    base=np.frombuffer(first,'u1').reshape(12,270,480,3).mean(0)
    return base,detect(base)


def render(file, out, h264, measured_fps=None):
    emit(1,'Analisando a luz e o enquadramento…')
    w,h,fps,count,depth,source=metadata(file,measured_fps)
    base,mirror=reference(file)
    fmt='p010le' if depth==10 else 'nv12'
    rate=round(max(30,58*(w*h/8294400)*max(1,float(fps)/30)))
    if shutil.disk_usage(out.parent).free < rate*1e6/8*count/float(fps)*2.3+200e6:
        raise ValueError('Espaço insuficiente para o vídeo e a cópia temporária.')
    emit(4,'Preparando o recorte e o mapa de luz…')
    with tempfile.TemporaryDirectory(prefix='klipe-estudio-') as tmp:
        work=Path(tmp)
        params=f'#define W {w}\n#define H {h}\n#define DEPTH {depth}\n#define MIRROR {int(mirror)}\n'
        if not WINDOWS:
            (work/'grade.metal').write_text(params+(HERE/'grade.metal').read_text())
            sp.run(['/usr/bin/clang','-O3','-fobjc-arc',f'-DWIDTH={w}',f'-DHEIGHT={h}',f'-DDEPTH={depth}',
                    str(HERE/'engine.m'),'-framework','Foundation','-framework','Metal','-o','engine'],cwd=tmp,check=True)
        sp.run([FF,'-nostdin','-v','error','-i',str(file),'-map','0:v:0','-frames:v','12',
                '-pix_fmt',fmt,'-fps_mode','passthrough','-f','rawvideo','plate.yuv'],cwd=tmp,check=True)
        encoded=work/'intermediario.mp4'
        decoder=[FF,'-nostdin','-v','error','-xerror','-hwaccel','videotoolbox','-i',str(file),
                 '-map','0:v:0','-an','-pix_fmt',fmt,'-fps_mode','passthrough','-f','rawvideo','-']
        codec=(['-pix_fmt','nv12','-c:v','h264_videotoolbox','-profile:v','high'] if h264
               else ['-c:v','hevc_videotoolbox','-profile:v','main10','-tag:v','hvc1'])
        if WINDOWS:
            decoder.remove('-hwaccel')
            decoder.remove('videotoolbox')
            codec=gpu_win.codec(h264)
        color=['-color_primaries','bt709','-colorspace','bt709','-color_trc','bt709','-color_range','tv']
        encoder=[FF,'-v','error','-f','rawvideo','-pix_fmt','p010le','-s',f'{w}x{h}',
                 '-framerate',str(fps),'-i','-','-i',str(file),'-map','0:v','-map','1:a?','-c:a','copy',
                 *codec,'-b:v',f'{rate}M',*color,'-video_track_timescale',str(fps.numerator),
                 '-movflags','+faststart',str(encoded)]
        # Guia em fluxo, sem manter no disco dois vídeos auxiliares descompactados.
        ref=box(base,1)
        lamp=box(base,9)
        lamp=lamp[:,:,0]-lamp[:,:,2]
        engine = None
        procs=[]
        def launch(args, **kw):
            p=sp.Popen(args,cwd=tmp,**kw)
            procs.append(p)
            return p
        try:
            mini=launch(mini_cmd(file)+['-'],stdout=sp.PIPE)
            big=launch(decoder,stdout=sp.PIPE)
            if WINDOWS:
                engine=gpu_win.Engine(w,h,depth,plate=work/'plate.yuv',mirror=mirror)
                guides=launch(encoder,stdin=sp.PIPE).stdin
            else:
                rd,wr=os.pipe()
                guides=os.fdopen(wr,'wb')
                try:
                    gpu=launch(['./engine',str(rd)],pass_fds=(rd,),stdin=big.stdout,stdout=sp.PIPE)
                finally:
                    os.close(rd)
                    big.stdout.close()
                enc=launch(encoder,stdin=gpu.stdout)
                gpu.stdout.close()
            with guides:
                unstable=0
                for i in range(count):
                    raw=mini.stdout.read(MINI)
                    if len(raw)!=MINI:
                        raise ValueError('O total de quadros não coincide com os metadados da fonte.')
                    v=np.frombuffer(raw,'u1').reshape(270,480,3)
                    d=box(v,1)-ref
                    delta=np.sqrt((d*d).sum(2)+2*(d[:,:,0]-d[:,:,1])**2)
                    # Uma mão pode cobrir um dos lados. Só recuse mudança persistente nos dois.
                    moved=min(np.mean(delta[5:100,:98]>36),np.mean(delta[5:100,382:]>36))
                    unstable=unstable+1 if moved>.50 else 0
                    if unstable>float(fps)*.5:
                        raise ValueError('Mudança de plano ou iluminação. Separe a tomada fixa antes de aplicar.')
                    guide=np.stack([delta,lamp],2).astype('float32' if WINDOWS else 'float16').tobytes()
                    guides.write(engine.frame(big.stdout.read(engine.size),guide) if WINDOWS else guide)
                    if i%max(12,count//90)==0:
                        emit(6+int(88*i/count),f'Tratando luz, ruído e textura · {i+1} de {count}')
                if mini.stdout.read(1):
                    raise ValueError('A duração real da fonte difere da informada.')
            if any(p.wait()!=0 for p in procs):
                raise ValueError('O processamento local falhou. Confira o formato e a disponibilidade da GPU.')
        finally:
            if engine is not None:engine.close()
            for p in procs:
                if p.poll() is None:
                    p.kill()
                p.wait()
        emit(96,'Conferindo a cor, os quadros e o áudio…')
        bsf=('h264_metadata' if h264 else 'hevc_metadata')+'=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0'
        sp.run([FF,'-nostdin','-v','error','-i',str(encoded),'-map','0','-c','copy','-bsf:v',bsf,*color,
                '-tag:v','avc1' if h264 else 'hvc1','-movflags','+faststart+write_colr',str(out)],check=True)
        final=streams(out)
        video=final[0]
        def audio(ss):
            return [(s['codec_name'],s.get('sample_rate'),s.get('channels'),s.get('nb_frames'))
                    for s in ss if s['codec_type']=='audio']
        if (int(video['nb_frames'])!=count or Fraction(video['avg_frame_rate'])!=fps or
            (video['width'],video['height'])!=(w,h) or audio(source)!=audio(final) or
            any(video.get(k)!='bt709' for k in ('color_primaries','color_transfer','color_space'))):
            raise ValueError('A verificação da fonte tratada falhou. O original foi mantido.')


if __name__=='__main__':
    if sys.argv[1]=='--analisar':
        FF,PROBE=sys.argv[3:5]
        try:
            metadata(sys.argv[2])
            reference(sys.argv[2])
            print('{"compativel":true}')
        except Exception:
            print('{"compativel":false}')
    else:
        try:
            render(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve(),'--h264' in sys.argv)
        except (sp.CalledProcessError,BrokenPipeError):
            sys.exit('Não foi possível processar esta fonte. Confira FFmpeg, a GPU e o áudio compatível com MP4.')
        except Exception as e:
            sys.exit(str(e))
