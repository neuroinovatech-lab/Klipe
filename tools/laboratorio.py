"""Exporta e mede a mesma timeline sintética em cada SO, sem acessar projetos reais."""
import argparse
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
FPS = 24
FRAMES = 24
SIZES = (1080, 2160)


def run(*args, timeout=180):
    p = subprocess.run(args, cwd=ROOT, capture_output=True, timeout=timeout,
                       env=dict(os.environ, PYTHONUTF8='1', KLIPE_SEM_GPU='1', KLIPE_COLOR_CPU='1'))
    if p.returncode:
        raise RuntimeError((p.stdout[-2400:] + p.stderr[-3200:]).decode('utf8', 'replace'))
    return p.stdout


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def timeline(folder, height):
    from motioncore.ffbin import ffmpeg, ffprobe
    width = height * 16 // 9
    base = 'projects/' + folder.name + '/'
    video = folder/'video.mp4'
    sound = folder/'tom.wav'
    run(ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i',
        f'color=c=0x284874:s={width}x{height}:r={FPS}:d=1',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video)
    run(ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i',
        'sine=frequency=1760:sample_rate=48000:duration=0.25', sound)
    for src, duration in [(video,1), (sound,.25)]:
        info = json.loads(run(ffprobe(), '-v','error','-show_streams','-show_format','-of','json',src))
        check(abs(float(info['format']['duration'])-duration)<.03, 'Duração da fonte')
        if src == video:
            v = next(s for s in info['streams'] if s['codec_type']=='video')
            check((v['width'],v['height'],v['r_frame_rate'])==(width,height,'24/1'), 'Vídeo de origem')
    luts = folder/'luts'
    luts.mkdir()
    # Inverter os canais R e B torna a ausência da LUT mensurável.
    (luts/'troca.cube').write_text('LUT_3D_SIZE 2\n'+''.join(
        f'{b} {g} {r}\n' for b in range(2) for g in range(2) for r in range(2)), encoding='ascii')
    clip = dict(id='v1',src=base+'video.mp4',startSec=0,endSec=1,cameraLut='troca')
    graph = dict(links=dict(out='mask',mask='particles'),shape='rect',color='#ffffff',
                 values=dict(count=190,radius=24,amount=1,mw=40,mh=80,speed=18),
                 keys=dict(mx=[[0,25],[.25,25],[.75,75],[1,75]]))
    cfg = dict(projectName=folder.name,videoDuration=1,videoSrc=clip['src'],fps=FPS,
               width=width,height=height,aspectRatio='16:9',videoClips=[clip],cameraLuts={'troca':{}},
               titles=[dict(id='t1',text='Klipe',style='lower3rd',startSec=0,endSec=1,fusion=graph)],
               sfx=[dict(id='s1',src=base+'tom.wav',volume=.8,startSec=.5,endSec=.75,sfxGainDb=-2)],
               brolls=[],zooms=[],musicTracks=[],captions=[],keepRanges=[],showCaptions=False,
               audioRegions=[],shortsClips=[],shapes=[])
    conf = folder/'edit_config.json'
    conf.write_text(json.dumps(cfg), encoding='utf8')
    run(sys.executable, 'skills/klipe-editor/scripts/validate_project.py', conf)
    return conf, cfg


def measure(folder, height):
    import numpy as np
    from motioncore.ffbin import ffmpeg, ffprobe
    from motioncore.scene import Title, TitleRenderer
    from motioncore.render import render_title_mov
    conf,cfg = timeline(folder,height)
    file = folder/'exportação final.mp4'
    start = time.monotonic()
    run(sys.executable,'forge_render.py','--config',conf,'--out',file,'--no-cache',
        '--per-title-workers','1','--encoder','cpu',timeout=420)
    elapsed = round(time.monotonic()-start,2)
    streams = json.loads(run(ffprobe(),'-v','error','-show_streams','-of','json',file))['streams']
    v,a = [next(s for s in streams if s['codec_type']==kind) for kind in ('video','audio')]
    check((v['width'],v['height'],v['codec_name'],int(v['nb_frames']),v['avg_frame_rate'])==
          (cfg['width'],height,'h264',FRAMES,'24/1'), 'Formato ou contagem de quadros incorreta')
    check(a['codec_name']=='aac' and a['channels']==2 and abs(float(a['duration'])-1)<.05,'Áudio incorreto')
    frames = np.frombuffer(run(ffmpeg(),'-v','error','-i',file,'-vf','scale=160:90:flags=area',
                               '-pix_fmt','rgb24','-f','rawvideo','-'),np.uint8).reshape(-1,90,160,3)
    check(len(frames)==FRAMES,'Decodificação incompleta')
    rgb = frames[:,:6].mean(axis=(1,2))
    check(np.max(abs(rgb-[116,72,40]))<14,f'LUT ausente ou incorreta: {rgb[0]}')
    # Compara a transparência no compositor de prévia com os pontos visíveis no MP4.
    renderer = TitleRenderer(Title.from_dict(cfg['titles'][0]),cfg['width'],height,FPS)
    # O player reconstrói a cor e a transparência a partir de duas metades do H.264.
    preview = folder/'preview.mp4'
    render_title_mov(cfg['titles'][0],preview,cfg['width'],height,FPS,codec='preview')
    packed = np.frombuffer(run(ffmpeg(),'-v','error','-i',preview,'-vf','scale=320:90:flags=area',
                               '-pix_fmt','rgb24','-f','rawvideo','-'),np.uint8).reshape(-1,90,320,3)
    check(len(packed)==FRAMES,'Prévia incompleta')
    samples = []
    for i in (3,6,12,18,21):
        pixels = frames[i].astype(float)
        visible = pixels[:,:,1] > 140
        _,xs = np.where(visible)
        check(len(xs)>50,f'Partículas ausentes no quadro {i}')
        center = max(25,min(75,25+(i-6)*50/12))*1.6
        check(abs(xs.mean()-center)<10 and max(abs(xs-center))<=34,f'Máscara incorreta em {i}')
        alpha = renderer.render_still(i).toarray()[:,:,3]
        proxy = alpha.reshape(90,height//90,160,height//90).mean(axis=(1,3))>95
        overlap = (visible & proxy).sum() / (visible | proxy).sum()
        check(overlap>.78,f'Prévia e exportação divergiram no quadro {i}: {overlap:.3f}')
        matte = packed[i,:,160:,1]
        color = packed[i,:,:160,1]
        check((matte>160).any() and color[matte>160].mean()>220,'Partículas escuras na prévia')
        player = matte > 95
        video_overlap = (visible & player).sum() / (visible | player).sum()
        check(video_overlap>.78,f'Prévia H.264 divergente no quadro {i}: {video_overlap:.3f}')
        samples.append([i,round(float(xs.mean()),2),len(xs),round(float(overlap),3),round(float(video_overlap),3)])
    pcm = np.frombuffer(run(ffmpeg(),'-v','error','-i',file,'-ac','1','-ar','48000','-f','f32le','-'),'<f4')
    check(48000<=len(pcm)<=50176 and np.isfinite(pcm).all() and np.max(abs(pcm))<.99,'Duração ou pico de áudio')
    bins = abs(np.fft.rfft(pcm[:48000].reshape(20,2400),axis=1))/1200
    voice,fx = bins[:,22],bins[:,88]
    check(voice.min()>.025 and fx[10:15].min()>.015 and max(*fx[:10],*fx[15:])<.005,'SFX ou voz fora do tempo')
    print(f'{height}p OK em {elapsed}s, máscara e som verificados',flush=True)
    return dict(seconds=elapsed,frames=len(frames),rgb=rgb.mean(axis=0).round(2).tolist(),
                samples=samples,voice=round(float(voice.mean()),5),fx=round(float(fx[10:15].mean()),5))


def compare(first, second):
    check(first['platform'].startswith('win32-') and second['platform'].startswith('darwin-'),
          'São necessários relatórios reais de Windows e macOS')
    check(first['revision']==second['revision'], 'Revisões diferentes')
    for h in map(str,SIZES):
        x,y = first[h], second[h]
        check(x['frames']==y['frames']==FRAMES,'Quadros divergentes')
        for k,limit in [('rgb',6),('voice',.004),('fx',.004)]:
            a,b = x[k], y[k]
            delta = max(abs(i-j) for i,j in zip(a,b,strict=True)) if k=='rgb' else abs(a-b)
            check(delta<limit,f'{h}p {k} divergiu por {delta}')
        check(len(x['samples'])==len(y['samples'])==5,'Faltam amostras de composição')
        for p,q in zip(x['samples'],y['samples'],strict=True):
            check(min(p[3],q[3],p[4],q[4])>.78,'A prévia diverge do vídeo')
            check(p[0]==q[0] and abs(p[1]-q[1])<2 and abs(p[2]-q[2])<.1*p[2],f'Quadro divergente {h}p {p} {q}')
        print(h,'OK',first['platform'],x['seconds'],'s /',second['platform'],y['seconds'],'s')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--compare',type=Path,nargs=2)
    parser.add_argument('--output',type=Path,default=ROOT/'output'/'lab.json')
    args=parser.parse_args()
    if args.compare:
        compare(*(json.loads(p.read_text(encoding='utf8')) for p in args.compare))
    else:
        report=dict(platform=sys.platform+'-'+platform.machine(),revision=run('git','rev-parse','HEAD').decode().strip())
        projects=ROOT/'public'/'projects'
        projects.mkdir(parents=True,exist_ok=True)
        for h in SIZES:
            with tempfile.TemporaryDirectory(dir=projects,prefix='klipe-lab-') as name:
                report[str(h)]=measure(Path(name),h)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open('w',encoding='utf8') as f:
            json.dump(report,f,indent=2)
