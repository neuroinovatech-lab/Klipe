"""Local exports derived from a saved Klipe revision. No uploads."""
import hashlib, json, os, re, subprocess, sys, tempfile, zipfile, uuid
from pathlib import Path
import numpy as np
from motioncore.ffbin import ffmpeg, ffprobe

ROOT=Path(__file__).resolve().parent
PUBLIC=ROOT/'public'
MEDIA={'.wav','.mp3','.m4a','.ogg','.flac','.aac','.opus','.mp4','.webm','.mov','.mkv','.m4v','.mxf','.avi','.mts','.m2ts','.png','.jpg','.jpeg','.svg','.webp','.gif','.cube','.glb','.gltf','.otf','.ttf','.woff','.woff2','.dng','.nef','.arw','.cr2','.cr3','.tif','.tiff','.exr'}
def run(*args,timeout=3600):
    cmd=list(map(str,args))
    p=subprocess.run(cmd,cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if p.returncode:
        msg=(p.stderr or p.stdout).decode(errors='replace')[-480:]
        print(msg,file=sys.stderr)
        raise ValueError('Falha ao processar '+Path(cmd[0]).stem+'. Verifique os arquivos e o espaço livre.')
    return p.stdout

def ff(*args):
    return run(ffmpeg(),'-nostdin','-v','error','-n',*args)

def probe(f):
    return json.loads(run(ffprobe(),'-v','error','-show_streams','-of','json',f))['streams']

def sha(f):
    with open(f,'rb') as h:return hashlib.file_digest(h,'sha256').hexdigest()

def refs(obj):
    if isinstance(obj,dict):
        for key,v in obj.items():
            if key not in {'label','text','text1','text2','text3','description'}:yield from refs(v)
    elif isinstance(obj,list):
        for v in obj:yield from refs(v)
    elif isinstance(obj,str) and len(obj)<2048 and '\n' not in obj:
        if re.search(r'^(?:[a-zA-Z]:[\\/]|https?://|file:|\\\\|/Users/|/home/)',obj):
            raise ValueError('O projeto contém caminho externo. Vincule a mídia localmente.')
        if Path(obj).suffix.lower() in MEDIA:yield obj

def assets(c,slug):
    found={}
    for src in set(refs(c)):
        rel=Path(src)
        if not rel.parts or '\\' in src or ':' in src or rel.is_absolute() or '..' in rel.parts:
            raise ValueError('Caminho de mídia inválido.')
        project=rel.parts[:2]==('projects',slug)
        if not project and rel.parts[0] not in {'fonts','sfx','klipe_lut_library','luts','models','music','assets'}:
            raise ValueError('Dependência externa ou de outro projeto. Importe para a biblioteca local.')
        base=PUBLIC/('projects/'+slug if project else rel.parts[0])
        file=PUBLIC/rel
        if base.resolve()!=base or not file.resolve().is_relative_to(base) or not file.is_file():
            raise ValueError('Dependência ausente ou fora da pasta permitida: '+rel.name)
        found[file.relative_to(ROOT).as_posix()]=file
    return found

def bundle(c,slug,config,out,files,include):
    files=dict(files)
    if any(b.get('surface') for b in c.get('brolls',[])):
        files['public/fonts/Montserrat-ExtraBold.ttf']=PUBLIC/'fonts/Montserrat-ExtraBold.ttf'
    files['public/projects/'+slug+'/edit_config.json']=config
    manifest={'project':slug,'media':include,'files':{},'externalFonts':[]}
    for t in c.get('titles',[]):
        for key,v in t.items():
            if key.startswith('font') and isinstance(v,str) and v and not v.startswith('fonts/'):
                manifest['externalFonts'].append(v)
    with zipfile.ZipFile(out,'x',allowZip64=True) as z:
        for name,file in sorted(files.items()):
            if file.is_symlink() or not file.is_file():raise ValueError('Falta '+file.name)
            send=include or file.suffix.lower() in {'.json','.ttf','.otf','.cube','.woff','.woff2'}
            manifest['files'][name]=dict(sha256=sha(file),bytes=file.stat().st_size,included=send)
            if send:z.write(file,name)
        if 'public/fonts/Montserrat-ExtraBold.ttf' in files:
            license=(PUBLIC/'fonts/Inter-Black-14-OFL.txt').read_text(encoding='utf8').split('\n',1)[1]
            z.writestr('public/fonts/Montserrat-OFL.txt','Copyright 2011 The Montserrat Project Authors (https://github.com/JulietaUla/Montserrat)\n'+license)
        z.writestr('manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
        z.writestr('LEIA-ME.txt','Abra em uma instalação do Klipe atualizada. Verifique com python klipe_delivery.py --verify pacote.zip antes de copiar. Extraia em uma pasta vazia. Copie public/projects/'+slug+' para public/projects/ sem substituir projetos existentes. Confira os arquivos de fontes e LUTs em public e instale apenas os ausentes. O manifesto lista fontes externas e mídias omitidas. Não inclui o aplicativo.')
    return verify(out)

def verify(file):
    with zipfile.ZipFile(file) as z:
        m=json.loads(z.read('manifest.json'))
        entries=z.namelist()
        expected={'manifest.json','LEIA-ME.txt'}
        if 'public/fonts/Montserrat-ExtraBold.ttf' in m['files']:expected.add('public/fonts/Montserrat-OFL.txt')
        for name,item in m['files'].items():
            if not name.startswith('public/') or '..' in name.split('/') or '\\' in name or ':' in name:raise ValueError('Caminho inválido')
            if not item['included']:continue
            expected.add(name)
            with z.open(name) as h:
                if z.getinfo(name).file_size!=item['bytes'] or hashlib.file_digest(h,'sha256').hexdigest()!=item['sha256']:
                    raise ValueError('Divergência em '+name)
        if len(entries)!=len(expected) or set(entries)!=expected:raise ValueError('Conteúdo divergente')
    return {'checked':sum(f['included'] for f in m['files'].values()),'omitted':sum(not f['included'] for f in m['files'].values()),'fonts':m.get('externalFonts',[])}

def transforms(linear=False):
    import PyOpenColorIO as oc
    cfg=oc.Config.CreateFromBuiltinConfig('studio-config-v2.2.0_aces-v1.3_ocio-v2.4')
    def display(space,prefix,direction):
        view=next(v for v in cfg.getViews(space) if v.startswith(prefix))
        return cfg.getProcessor('ACEScg',space,view,direction).getDefaultCPUProcessor()
    sdr='Rec.1886 Rec.709 - Display'
    src=cfg.getProcessor('Linear Rec.709 (sRGB)','ACEScg').getDefaultCPUProcessor() if linear else display(sdr,'ACES 1.0 - SDR',oc.TRANSFORM_DIR_INVERSE)
    return src,display(sdr,'ACES 1.0 - SDR',oc.TRANSFORM_DIR_FORWARD),display('Rec.2100-PQ - Display','ACES 1.1 - HDR',oc.TRANSFORM_DIR_FORWARD)

def raw_frame(file):
    import rawpy
    with rawpy.imread(str(file)) as r:
        return r.postprocess(output_color=rawpy.ColorSpace.sRGB,output_bps=16,gamma=(1,1),use_camera_wb=True,no_auto_bright=True).astype('f')/65535

def develop(file,out):
    import tifffile
    a=raw_frame(file)
    src,sdr,pq=transforms(True)
    src.applyRGB(a)
    tifffile.imwrite(out/'ACEScg.tif',a,photometric='rgb')
    for proc,name in [(sdr,'Rec709'),(pq,'Rec2100-PQ')]:
        b=a.copy()
        proc.applyRGB(b)
        tifffile.imwrite(out/(name+'.tif'),np.rint(np.clip(b,0,1)*65535).astype('uint16'),photometric='rgb')
    return list(a.shape[:2])

def hdr(master,out):
    src,_,pq=transforms()
    # .cube uses R as the fastest varying coordinate.
    cube=np.indices((65,65,65),dtype='f')[::-1].reshape(3,-1).T.copy()/64
    src.applyRGB(cube)
    pq.applyRGB(cube)
    with tempfile.TemporaryDirectory(dir=out.parent) as td:
        lut=Path(td)/'pq.cube'
        np.savetxt(lut,np.clip(cube,0,1),fmt='%.8f',header='LUT_3D_SIZE 65',comments='')
        # Use relative path inside the job, with no user-controlled filter syntax.
        name=lut.relative_to(ROOT).as_posix()
        vf='scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrp16le,lut3d=file='+name+':interp=tetrahedral,scale=in_range=pc:out_color_matrix=bt2020:out_range=tv,format=yuv420p10le'
        ff('-i',master,'-vf',vf,'-c:v','libx265','-preset','veryfast','-x265-params','pools=6:log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc','-crf','17','-tag:v','hvc1','-pix_fmt','yuv420p10le','-color_range','tv','-colorspace','bt2020nc','-color_trc','smpte2084','-color_primaries','bt2020','-c:a','aac','-b:a','192k','-movflags','+faststart',out)

CHANNELS=('FL','FR','FC','LFE','SL','SR','TFL','TFR')
def spatial(master,out,center,extra=None,channel='SL',level=-9):
    if channel not in CHANNELS or not -60<=level<=0:raise ValueError('Escolha um canal e ganho válidos.')
    command=['-i',master]
    route='FC=0.5*c0+0.5*c1' if center else 'FL=c0|FR=c1'
    graph='[0:a]aresample=48000,aformat=channel_layouts=stereo,pan=5.1.2|'+route+'[base]'
    final='base'
    if extra:
        command+=['-i',extra]
        low=',lowpass=f=120' if channel=='LFE' else ''
        graph+=f';[1:a]aresample=48000,aformat=channel_layouts=mono,volume={level}dB{low},pan=5.1.2|{channel}=c0[fx];[base][fx]amix=inputs=2:duration=first:normalize=0[bed]'
        final='bed'
    ff(*command,'-filter_complex',graph,'-map','['+final+']','-c:a','pcm_s24le','-ar','48000','-rf64','auto',out)
    if probe(out)[0].get('channel_layout')!='5.1.2':raise ValueError('O FFmpeg local não confirmou 5.1.2.')

def preview_levels(src,out):
    v=next(s for s in probe(src) if s['codec_type']=='video')
    if v.get('color_range')!='pc' or v.get('pix_fmt') not in ('yuvj420p','yuv420p') or v.get('color_transfer','unknown') not in ('unknown','bt709','smpte170m'):return False
    matrix=v.get('color_space','unknown')
    if matrix not in ('unknown','bt709','smpte170m','bt470bg'):return False
    if matrix=='unknown':matrix='bt709' if v['width']>=1280 else 'smpte170m'
    ff('-i',src,'-map','0:v:0','-map','0:a:0?','-vf','scale=in_range=pc:out_range=tv,format=yuv420p',
       '-color_range','tv','-colorspace',matrix,'-color_primaries','bt709','-color_trc','bt709',
       '-fps_mode','passthrough','-c:v','libx264','-threads','6','-preset','veryfast','-crf','15','-g','24',
       '-c:a','copy','-movflags','+faststart',out)
    dst=probe(out)[0]
    if dst.get('color_range')!='tv' or any(v.get(k)!=dst.get(k) for k in ('width','height','nb_frames')) or abs(float(v['duration'])-float(dst['duration']))>.002:
        raise ValueError('Não foi possível preservar a duração e os quadros da prévia.')
    return True

def execute(slug,q):
    if not re.fullmatch('[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,89}',slug):raise ValueError('Projeto inválido.')
    folder=PUBLIC/'projects'/slug
    config=folder/'edit_config.json'
    if config.resolve()!=config:raise ValueError('Projeto vinculado fora da instalação.')
    data=config.read_bytes()
    rev=hashlib.sha1(data).hexdigest()[:16]
    if rev!=q['revision']:raise ValueError('A versão salva mudou. Atualize a montagem.')
    c=json.loads(data)
    if c.get('projectName',slug)!=slug:raise ValueError('Confira o nome do projeto.')
    files=assets(c,slug)
    renders=folder/'renders'
    if renders.resolve()!=renders:raise ValueError('Destino externo.')
    renders.mkdir(exist_ok=True)
    job=q['action']
    dest=renders/('entrega-'+uuid.uuid4().hex[:12])
    meta=dict(revision=rev,action=job)
    with tempfile.TemporaryDirectory(dir=renders) as temp:
        w=Path(temp)
        cfg=w/'edit_config.json'
        cfg.write_bytes(data)
        def pick(name,suffix):
            if not name or name!=Path(name).name or Path(name).suffix.lower() not in suffix:raise ValueError('Arquivo inválido.')
            f=folder/name
            if f.resolve()!=f or not f.is_file():raise ValueError('Arquivo externo ou ausente.')
            return f
        if job=='levels':
            meta['copies']={}
            sources=[c.get('videoSrc')]+[b.get('src') for b in c.get('brolls',[]) if not (b.get('alpha') or b.get('surface'))]
            for src in dict.fromkeys(sources):
                if not src or not src.lower().endswith('.mp4') or 'public/'+src not in files:continue
                f=files['public/'+src]
                stamp=f.stat()
                name='levels-'+str(len(meta['copies']))+'.mp4'
                if preview_levels(f,w/name):
                    meta['copies'][src]=dict(file=name,size=stamp.st_size,mtime=int(stamp.st_mtime*1000))
        elif job in ('pack','offline'):
            meta.update(bundle(c,slug,cfg,w/'Projeto.zip',files,job=='pack'))
        elif job=='raw':
            meta['size']=develop(pick(q['source'],{'.dng','.nef','.cr2','.cr3','.arw'}),w)
        else:
            master=w/'Master.mov'
            if job=='master':
                run(sys.executable,'-B','forge_render.py','--config',cfg,'--codec','prores','--out',master,'--per-title')
                ff('-i',master,'-vf',"scale=w='min(iw,1280)':h=-2:flags=lanczos,format=yuv420p",'-c:v','libx264','-preset','fast','-crf','21','-c:a','aac','-b:a','160k','-movflags','+faststart',w/'Revisao.mp4')
                for f in [master,w/'Revisao.mp4']:
                    v,a=probe(f)[:2]
                    if abs(float(v['duration'])-c['videoDuration'])>1/c['fps'] or abs(float(v['duration'])-float(a['duration']))>.06:raise ValueError('Duração inesperada na entrega.')
                    if f==master and (v['pix_fmt']!='yuv422p10le' or a['codec_name']!='pcm_s24le'):raise ValueError('Confira o formato do master.')
                meta['frames']=int(probe(master)[0]['nb_frames'])
            elif job in ('pq','audio','loudness','levelmix','temporal','testnr'):
                if not re.fullmatch('entrega-[a-f0-9]{12}',q['master']):raise ValueError('Gere o master primeiro.')
                master=renders/q['master']/'Master.mov'
                info=master.parent/'entrega.json'
                if master.resolve()!=master or info.resolve()!=info or not info.exists():raise ValueError('Master ausente.')
                m=json.loads(info.read_bytes())
                if m['revision']!=rev or m['files']['Master.mov']!=sha(master):raise ValueError('O master mudou. Gere novamente.')
                meta['master']=q['master']
                if job in ('temporal','testnr'):
                    from klipe_temporal import render
                    temp=w/'Temporal.mov'
                    partial=job=='testnr'
                    data=render(master,temp,q['strength'],q['at'] if partial else None)
                    if partial:
                        from fractions import Fraction
                        fps=Fraction(probe(master)[0]['avg_frame_rate'])
                        ff('-ss',float(data['first']/fps),'-i',master,'-i',temp,
                           '-filter_complex','[0:v]crop=iw/2:ih:0:0[a];[1:v]crop=iw/2:ih:iw/2:0[b];[a][b]hstack=shortest=1,drawbox=x=iw/2-1:y=0:w=2:h=ih:color=white@0.65:t=fill,format=yuv420p[out]',
                           '-map','[out]','-map','1:a:0','-c:v','libx264','-crf','14','-preset','veryfast','-c:a','aac','-movflags','+faststart',w/'Comparar.mp4')
                        temp.unlink()
                    meta['temporal']=data
                elif job in ('loudness','levelmix'):
                    from klipe_loudness import analyze
                    meta['meter']=analyze(master,w,job=='levelmix')
                elif job=='pq':
                    hdr(master,w/'Prova-PQ.mp4')
                    v=probe(w/'Prova-PQ.mp4')[0]
                    if v.get('color_transfer')!='smpte2084' or v.get('pix_fmt')!='yuv420p10le' or v.get('color_primaries')!='bt2020':raise ValueError('Sinal PQ inválido.')
                else:
                    extra=pick(q['source'],{'.wav','.flac','.mp3','.m4a'}) if q.get('source') else None
                    spatial(master,w/'Mix-512.wav',q.get('center') is True,extra,q.get('channel','SL'),float(q.get('db',-9)))
                    meta.update(center=q.get('center') is True,extra=extra.name if extra else None,channel=q.get('channel'),db=q.get('db'))
            else:raise ValueError('Operação inválida.')
        cfg.unlink()
        meta['files']={f.name:sha(f) for f in w.iterdir() if f.is_file()}
        (w/'entrega.json').write_text(json.dumps(meta,indent=2),encoding='utf8')
        Path(w).rename(dest)
    return dict(meta,id=dest.name)

if __name__=='__main__':
    try:
        if sys.argv[1]=='--verify':result=verify(Path(sys.argv[2]))
        else:result=execute(sys.argv[1],json.loads(sys.stdin.buffer.read()))
    except (ValueError,FileNotFoundError,KeyError,ImportError) as e:
        result={'error':str(e)[:250]}
    sys.stdout.buffer.write(json.dumps(result).encode())
