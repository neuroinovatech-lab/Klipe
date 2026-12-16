"""Enquadramento por trecho e LUTs de câmera do próprio projeto."""
import math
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


def grade_filters(cfg, public):
    """Retorna uma cadeia que aceita uma entrada e produz uma saída."""
    fps = number(cfg.get('fps'),30)
    luts = cfg.get('cameraLuts') or {}
    groups, fades = defaultdict(list), []
    def lut(key):
        if not re.fullmatch('[a-zA-Z0-9_-]+', key) or key not in luts:
            raise ValueError('Perfil de câmera inválido')
        root = (public / Path(cfg['videoSrc']).parent / 'luts').resolve()
        path = (root / (key+'.cube')).resolve()
        if not path.is_relative_to(public.resolve()) or path.parent != root or not path.is_file():
            raise ValueError(f'LUT ausente no projeto: {key}')
        file = path.as_posix().replace(':',r'\:').replace("'",r"'\''")
        return f"lut3d=file='{file}':interp=trilinear"
    clips = cfg.get('videoClips') or []
    if not any(c.get('cameraLut') or c.get('blackFadeSec') for c in clips):
        return ''
    for start,end,c in windows(clips):
        a,b = math.ceil(start*fps-1e-7), math.ceil(end*fps-1e-7)
        if b<=a:
            continue
        mix = max(0,min(100,number(c.get('lutMix'),100)))/100
        dest = c.get('cameraLut')
        length = max(0,round(number(c.get('lutFadeSec'))*fps))
        prev = c.get('lutFrom') if length else None
        if dest and mix:
            groups[(dest,mix,prev,length if prev else 0,a if prev else 0)].append((a,b))
        n = min(b-a-1,round(number(c.get('blackFadeSec'))*fps))
        if n>0:
            fades.append(f"fade=out:s={b-1-n}:n={n}:enable='between(n,{b-1-n},{b-1})'")
    chain = ['format=gbrp'] if groups else []
    for i,((key,mix,prev,length,a),spans) in enumerate(groups.items()):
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
    if groups:
        chain.append('format=yuv420p')
    return ','.join(chain+fades)
