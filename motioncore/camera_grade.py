"""Enquadramento por trecho e LUTs de câmera do próprio projeto."""
import json
import math
from functools import lru_cache
import re
from collections import defaultdict
from pathlib import Path


def number(x, default=0):
    try:
        n = float(x)
        return n if math.isfinite(n) else default
    except (ValueError, TypeError):
        return default


def framing(z, t):
    duration = number(z.get("moveSec"), z["endSec"] - z["startSec"])
    p = max(0, min(1, (t-z["startSec"]) / duration)) if duration > 0 else 1
    mode = z.get("easing")
    if mode == "smooth":
        p = p*p*(3-2*p)
    elif mode == "gentleOut":
        p = 1-(1-p)**1.3
    elif mode == "easeIn":
        p = p**3
    elif mode == "easeOut":
        p = 1-(1-p)**3
    elif mode == "easeInOut":
        p = 2*p*p if p < .5 else 1-2*(1-p)**2
    def mix(a, b, default):
        return number(z.get(a), default)*(1-p) + number(z.get(b), default)*p
    return mix('fromScale','intensity',1), mix('fromX','toX',0), mix('fromY','toY',0)


def windows(clips):
    """A primeira camada ativa vence em intervalos semiabertos."""
    bounds = sorted({number(c[k]) for c in clips for k in ('startSec','endSec')})
    for start, end in zip(bounds, bounds[1:]):
        clip = next((c for c in clips if c['startSec'] <= start < c['endSec']), None)
        if clip:
            yield start, end, clip


def framing_filter(cfg, width, height):
    fps = number(cfg.get('fps'), 30)
    # perspective conta 'in' a partir de 1. Os quatro cantos variam em
    # ponto flutuante para evitar o tremor de scale/crop arredondados.
    regions = []
    for start, end, z in windows(cfg.get('zooms', [])):
        if z.get('direction') != 'framing':
            continue
        a, b = math.ceil(start*fps-1e-7), math.ceil(end*fps-1e-7)
        if b <= a:
            continue
        length = number(z.get('moveSec'), z['endSec'] - z['startSec'])
        p = f"clip((in-1-{z['startSec']*fps:.10f})/{max(length*fps,1e-8):.10f},0,1)"
        easing = z.get('easing')
        q = {'smooth':f'{p}*{p}*(3-2*{p})', 'gentleOut':f'1-pow(1-{p},1.3)',
             'easeIn':f'pow({p},3)', 'easeOut':f'1-pow(1-{p},3)',
             'easeInOut':f'if(lt({p},0.5),2*{p}*{p},1-2*pow(1-{p},2))'}.get(easing,p)
        def corners(initial):
            s, x, y = (number(z.get('fromScale'),1),number(z.get('fromX')),number(z.get('fromY'))) if initial else (
                number(z.get('intensity'),1),number(z.get('toX')),number(z.get('toY')))
            return [x+(1-s)*width/2, x+(1+s)*width/2, y+(1-s)*height/2, y+(1+s)*height/2]
        values = [f'{v:.8f}+({w-v:.8f})*({q})' if length > 0 and abs(v-w)>1e-7 else f'{w:.8f}'
                  for v,w in zip(corners(True), corners(False))]
        regions.append((a,b,values))
    if not regions:
        return ''
    def expr(rows, index):
        identity = ['0','W','0','H'][index]
        if len(rows)==1:
            a,b,v = rows[0]
            return f"if(between(in,{a+1},{b}),{v[index]},{identity})"
        m = len(rows)//2
        return f"if(lte(in,{rows[m][0]}),{expr(rows[:m],index)},{expr(rows[m:],index)})"
    x0,x1,y0,y1 = [expr(regions,i) for i in range(4)]
    enabled = '+'.join(f'between(n,{a},{b-1})' for a,b,_ in regions)
    return (f"perspective=sense=destination:eval=frame:enable='{enabled}':"
            f"x0='{x0}':x1='{x1}':x2='{x0}':x3='{x1}':"
            f"y0='{y0}':y1='{y0}':y2='{y1}':y3='{y1}'")


def noise_filter(cfg):
    # Match video-noise.js. Run on the source before scaling, LUTs and layers.
    value = number(cfg.get('videoNoise'))
    if not 0 < value <= 100 or not float(value).is_integer():
        return ''
    return 'hqdn3d=' + ':'.join(f'{value*k:.3f}' for k in (.048,.064,.12,.144))


def _fine_cube(raw):
    return _cached_cube(json.dumps({k:v for k,v in raw.items() if k not in ('keys','name')},sort_keys=True,allow_nan=False))

@lru_cache(maxsize=256)
def _cached_cube(encoded):
    """A tabela é idêntica à textura RGBA8 usada pelo monitor."""
    raw=json.loads(encoded)
    import hashlib, shutil, subprocess, tempfile, os
    root = Path(__file__).resolve().parent.parent
    player = root / 'public/klipe_player.js'
    cmd = shutil.which('node')
    if not cmd and (root/'.klipe-runtime.json').is_file():
        cmd = json.loads((root/'.klipe-runtime.json').read_text()).get('node')
    if not cmd:
        raise RuntimeError('Node do Klipe indisponível para o ajuste de cor.')
    script = """
const fs=require('node:fs'), g=require(process.argv[1]).KlipeGrade;
const v=g.clean(JSON.parse(fs.readFileSync(0,'utf8')));
if (g.active(v)) {
  process.stdout.write(JSON.stringify(v.mask)+'\\n');
  process.stdout.write(Buffer.from(g.cube(v)));
}
"""
    data = subprocess.run([cmd,'-e',script,str(player)],input=json.dumps(raw,allow_nan=False).encode(),
                          stdout=subprocess.PIPE,timeout=20,check=True).stdout
    if not data:
        return None
    header,rgba=data.split(b'\n',1)
    if len(rgba)!=33**3*4:
        raise ValueError('Tabela de cor incompleta.')
    directory=root/'output'/'.forge_cache'/'cor'
    directory.mkdir(exist_ok=True,parents=True)
    target=directory/(hashlib.sha256(rgba).hexdigest()+'.cube')
    if not target.exists():
        table=['%.8f'%(x/255) for x in range(256)]
        with tempfile.NamedTemporaryFile('w',dir=directory,delete=False) as out:
            out.write('LUT_3D_SIZE 33\n')
            for i in range(0,len(rgba),4):
                out.write(' '.join(table[c] for c in rgba[i:i+3])+'\n')
        os.replace(out.name,target)
    return target,json.loads(header)


def _fine_filter(index, grade, spans):
    path,m,keys,origin=grade
    file=path.as_posix().replace(':',r'\:').replace("'",r"'\''")
    enabled='+'.join(f'between(n,{a},{b-1})' for a,b in spans)
    op=f"lut3d=file='{file}':interp=trilinear:enable='{enabled}'"
    if not m['shape']:
        return op
    def coord(axis):
        base=m.get(axis,100 if axis=='scale' else 0)
        def at(k):
            value=k.get(axis,base)
            return math.radians(value) if axis=='angle' else value/100
        if not keys or all(at(k)==at(keys[0]) for k in keys):
            return str(at(keys[0] if keys else {}))
        expr=str(at(keys[-1]))
        for a,b in reversed(list(zip(keys,keys[1:]))):
            lo=a['t']+origin
            hi=b['t']+origin
            f=f'clip((T-{lo})/{hi-lo},0,1)'
            expr=f"if(lt(T,{hi}),{at(a)}+({at(b)-at(a)})*{f},{expr})"
        return expr
    x=f"((X+0.5)/W-({coord('x')}))"
    y=f"((Y+0.5)/H-({coord('y')}))"
    # Guardar as quatro expressões uma vez por avaliação do blend.
    setup=''
    if m['shape']!=3:
        setup=f"st(0,{x});st(1,{y});st(2,{coord('angle')});st(3,{coord('scale')});"
    if m['shape']!=3:
        setup+=f"st(4,(ld(0)*cos(ld(2))+ld(1)*sin(ld(2))*H/W)/({m['w']/200:.9f}*ld(3)));"
        setup+=f"st(5,(ld(1)*cos(ld(2))-ld(0)*sin(ld(2))*W/H)/({m['h']/200:.9f}*ld(3)));"
    dx,dy='abs(ld(4))','abs(ld(5))'
    distance={1:f'hypot({dx},{dy})',2:f'max({dx},{dy})',3:f'(1+2*{y})'}[m['shape']]
    weight=f"clip((1-{distance})/{max(.0001,m['soft']/100):.9f}+0.5,0,1)"
    if m['invert']:
        weight=f'(1-{weight})'
    if m['shape']==1:
        for u,v,r,s in m.get('protect',[]):
            weight+=f"*clip((hypot((ld(4)-({u}))/{r},(ld(5)-({v}))/{s})-0.55)*1.6,0,1)"
    return (f"split[origF{index}][srcF{index}];[srcF{index}]{op}[adjF{index}];"
            f"[origF{index}][adjF{index}]blend=all_expr='{setup}A+(B-A)*{weight}':enable='{enabled}'")


def serial_grades(c):
    nodes=c.get('colorNodes') or []
    if not isinstance(nodes,list) or len(nodes)>5:
        raise ValueError('Use até cinco nós adicionais por clipe.')
    for i,node in enumerate([c.get('advancedGrade') or {},*nodes]):
        if not node:
            continue
        keys=node.get('keys') or []
        if not isinstance(keys,list) or len(keys)>24 or any(not isinstance(k,dict)
                or not all(type(k.get(f)) in (int,float) and math.isfinite(k[f]) for f in ('x','y','t'))
                or not (0<=k['x']<=100 and 0<=k['y']<=100 and k['t']>=0)
                or any(f in k and (type(k[f]) not in (int,float) or not lo<=k[f]<=hi)
                       for f,lo,hi in (('angle',-1080,1080),('scale',10,500)))
                or (j and k['t']<=keys[j-1]['t']) for j,k in enumerate(keys)):
            raise ValueError('Posições inválidas na máscara.')
        yield i,node,keys


def groups_of_nodes(c):
    """Cada ramo recebe a mesma entrada. Um nó serial encerra o grupo."""
    shared=c.get('cameraGrade')
    if shared and shared.get('enabled') is not False:
        # Base global entre LUTs e nós locais, sem importar máscara nem animação.
        yield -1,[{k:shared[k] for k in ('wheels','hsl','curves') if k in shared}]
    stage,branches=0,[]
    for slot,raw,keys in serial_grades(c):
        if slot and raw.get('parallel') is not True:
            yield stage,branches
            stage,branches=slot,[]
        if raw.get('enabled') is not False:
            branches.append(raw)
    yield stage,branches


def lut_directory(public, cfg, key):
    """A sequence can share the LUTs saved at its project root."""
    if key.startswith('KLlib_'):
        return public / 'klipe_lut_library'
    src = Path(cfg['videoSrc'])
    local = public / src.parent / 'luts'
    if len(src.parts) > 3 and src.parts[0] == 'projects' and '..' not in src.parts:
        if not (local / (key + '.cube')).is_file():
            return public / 'projects' / src.parts[1] / 'luts'
    return local


def grade_filters(cfg, public):
    fine = defaultdict(list)
    """Retorna uma cadeia que aceita uma entrada e produz uma saída."""
    fps = number(cfg.get('fps'),30)
    luts = cfg.get('cameraLuts') or {}
    groups, fades = defaultdict(list), []
    def lut(key):
        shared = bool(re.fullmatch(r'KLlib_[A-Za-z0-9_-]+', key))
        if not re.fullmatch('[a-zA-Z0-9_-]+', key) or (not shared and key not in luts):
            raise ValueError('Perfil de câmera inválido')
        root = lut_directory(public, cfg, key).resolve()
        path = (root / (key+'.cube')).resolve()
        if not path.is_relative_to(public.resolve()) or path.parent != root or not path.is_file():
            raise ValueError(f'LUT ausente no projeto: {key}')
        file = path.as_posix().replace(':',r'\:').replace("'",r"'\''")
        return f"lut3d=file='{file}':interp=trilinear"
    clips = cfg.get('videoClips') or []
    if not any(c.get('cameraGrade') or c.get('colorNodes') or c.get('advancedGrade') or c.get('lutLayers') or c.get('cameraLut') or c.get('blackFadeSec') for c in clips):
        return ''
    for start,end,c in windows(clips):
        a,b = math.ceil(start*fps-1e-7), math.ceil(end*fps-1e-7)
        if b<=a:
            continue
        for stage,branches in groups_of_nodes(c):
            if branches:
                fine[stage,json.dumps(branches,sort_keys=True,allow_nan=False),
                     c['startSec'] if any(v.get('keys') for v in branches) else 0].append((a,b))
        nodes = c.get('lutLayers')
        if nodes is None:
            nodes = [{'key': c.get('cameraLut'), 'mix': c.get('lutMix', 100)}]
        if not isinstance(nodes,list) or len(nodes)>6:
            raise ValueError('A pilha de LUTs aceita até 6 camadas.')
        for stage,node in enumerate(nodes):
            dest = node.get('key')
            mix = max(0,min(100,number(node.get('mix'),100)))/100
            if not dest or not mix or node.get('enabled') is False:
                continue
            length = max(0,round(number(c.get('lutFadeSec'))*fps)) if stage==0 else 0
            prev = c.get('lutFrom') if length else None
            # Incluir a posição para não fundir repetições do mesmo LUT.
            groups[(stage,dest,mix,prev,length if prev else 0,a if prev else 0)].append((a,b))
        n = min(b-a-1,round(number(c.get('blackFadeSec'))*fps))
        if n>0:
            fades.append(f"fade=out:s={b-1-n}:n={n}:enable='between(n,{b-1-n},{b-1})'")
    chain = ['format=gbrp'] if groups else []
    for i,((stage,key,mix,prev,length,a),spans) in enumerate(sorted(groups.items(), key=lambda item:item[0][0])):
        enable = '+'.join(f'between(n,{u},{v-1})' for u,v in spans)
        # Fora da janela, o LUT com enable=0 passa o original sem alterações.
        op = lut(key)+f":enable='{enable}'"
        if prev:
            amt = f'pow(1-clip((N-1-{a})/{length},0,1),2)'
            op = (f"split[ca{i}][cb{i}];[ca{i}]{op}[cc{i}];"
                  f"[cb{i}]{lut(prev)}:enable='{enable}'[cd{i}];"
                  f"[cc{i}][cd{i}]blend=all_expr='A+(B-A)*{amt}':enable='{enable}'")
        if mix < 1:
            op = (f"split[raw{i}][in{i}];[in{i}]{op}[lut{i}];"
                  f"[raw{i}][lut{i}]blend=all_mode=normal:all_opacity={1-mix}:enable='{enable}'")
        chain.append(op)
    for idx,((slot,encoded,origin),spans) in enumerate(sorted(fine.items())):
        ops=[]
        for j,raw in enumerate(json.loads(encoded)):
            grade=_fine_cube(raw)
            if grade:
                ops.append(_fine_filter(f'{idx}_{j}',(*grade,raw.get('keys'),origin),spans))
        if not ops:
            continue
        if not chain:
            chain.append('format=gbrp')
        if len(ops)==1:
            chain.append(ops[0])
            continue
        # Somar os deltas, preservando a entrada nas regiões sem máscara.
        k=len(ops)
        stems=[f'[p{idx}_{j}]' for j in range(k+1)]
        ends=[f'[q{idx}_{j}]' for j in range(k)]
        parts=[f'split={k+1}'+''.join(stems)]
        parts.extend(stems[j]+op+ends[j] for j,op in enumerate(ops))
        weights=' '.join(['1']*k+[str(1-k)])
        parts.append(''.join(ends)+stems[-1]+f"mix=inputs={k+1}:weights='{weights}':scale=1")
        chain.append(';'.join(parts))
    if chain:
        chain.append('format=yuv420p')
    return ','.join(chain+fades)
