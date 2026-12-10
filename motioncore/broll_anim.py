"""B-roll animado no render: keyframes de posição/escala e máscara em degradê.

No preview, o shader do `public/klipe_player.js` (`KlipeBrollAnim`) desenha
isso a cada quadro. O ffmpeg não muda o tamanho de uma camada quadro a quadro,
então o render ASSA o b-roll animado num clipe do tamanho do quadro, com a cor
na metade esquerda e o alpha em cinza na direita: o formato `alpha` que o
`forge_render.py` já compõe. Depois disso ele é um b-roll comum, sem posição
nem escala. Fade, opacidade, Z e "acima dos títulos" continuam no ffmpeg.

As contas têm que ser as mesmas do preview:
  - keyframes `[t, valor, easing]`, `t` em segundos desde o início do clipe,
    o easing do keyframe i vale no trecho i→i+1, fora do intervalo segura a
    ponta, easing ausente ou desconhecido = "suave" (motioncore/cena/valores.py);
  - escala em torno do centro do quadro, posY positivo desce (como o resto do
    b-roll no render);
  - degradê em fração da ALTURA DA CAMADA, de cima para baixo, com smoothstep,
    preso à camada (anda junto com ela).

Uso pelo render: `assar_animados(cfg, public, cache_dir, ffmpeg, log)`.
"""
from __future__ import annotations

import hashlib
import json
import math
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

from .cena.valores import EASINGS, easing as _easing_motor

PROPS = ("posX", "posY", "scale")
VERSAO = 1   # muda o hash do cache quando a conta do assado muda


# ── as contas (espelho do KlipeBrollAnim) ────────────────────────────────
def _easing(nome):
    if isinstance(nome, (list, tuple)) and len(nome) == 4:
        try:
            return _easing_motor([float(v) for v in nome])
        except (TypeError, ValueError):
            pass
    if isinstance(nome, str) and nome in EASINGS:
        return EASINGS[nome]
    return EASINGS["suave"]


def _num(v, padrao):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return padrao
    return f if math.isfinite(f) else padrao


def limpar(ks):
    """Keyframes válidos em ordem de tempo; None se não sobrar nenhum."""
    if not isinstance(ks, list):
        return None
    ok = []
    for k in ks:
        if not isinstance(k, (list, tuple)) or len(k) < 2:
            continue
        t, v = _num(k[0], None), _num(k[1], None)
        if t is None or v is None:
            continue
        ok.append([t, v, k[2]] if len(k) > 2 and k[2] is not None else [t, v])
    ok.sort(key=lambda k: k[0])
    return ok or None


def valor(ks, t, padrao):
    ks = limpar(ks)
    if not ks:
        return padrao
    if len(ks) == 1 or t <= ks[0][0]:
        return ks[0][1]
    if t >= ks[-1][0]:
        return ks[-1][1]
    for i in range(len(ks) - 1):
        t0, v0 = ks[i][0], ks[i][1]
        t1, v1 = ks[i + 1][0], ks[i + 1][1]
        if t0 <= t <= t1:
            if t1 <= t0:
                return v1
            return v0 + (v1 - v0) * _easing(ks[i][2] if len(ks[i]) > 2 else None)((t - t0) / (t1 - t0))
    return ks[-1][1]


def pose(b: dict, rel: float) -> dict:
    """posX/posY/scale do b-roll `rel` segundos depois do início do clipe."""
    kf = b.get("keyframes") or {}
    return {
        "posX": valor(kf.get("posX"), rel, _num(b.get("posX"), 0.0)),
        "posY": valor(kf.get("posY"), rel, _num(b.get("posY"), 0.0)),
        "scale": max(0.01, valor(kf.get("scale"), rel, _num(b.get("scale"), 1.0) or 1.0)),
    }


def mascara(b: dict):
    """(modo, de, até): modo 0 = sem degradê, 1 = some embaixo, 2 = some em cima."""
    m = b.get("mask")
    if not isinstance(m, dict) or m.get("edge") not in ("bottom", "top"):
        return 0, 0.0, 1.0
    de = min(1.0, max(0.0, _num(m.get("from"), 0.0)))
    ate = min(1.0, max(0.0, _num(m.get("to"), 0.0)))
    if de > ate:
        de, ate = ate, de
    if ate - de < 0.001:
        ate = min(1.0, de + 0.001)
        de = ate - 0.001
    return (2 if m["edge"] == "top" else 1), de, ate


def animado(b: dict) -> bool:
    kf = b.get("keyframes") or {}
    return any(limpar(kf.get(p)) for p in PROPS) or mascara(b)[0] > 0


def fator_mascara(b: dict, altura: int) -> np.ndarray | None:
    """Multiplicador do alpha por LINHA da camada (altura,), ou None."""
    modo, de, ate = mascara(b)
    if not modo:
        return None
    # centro de cada linha, como o fragment shader amostra
    v = (np.arange(altura, dtype=np.float32) + 0.5) / altura
    k = np.clip((v - de) / (ate - de), 0.0, 1.0)
    k = k * k * (3.0 - 2.0 * k)
    return (1.0 - k) if modo == 1 else k


# ── o assado ─────────────────────────────────────────────────────────────
def _chave(b: dict, src: Path, W: int, H: int, fps: float) -> str:
    st = src.stat()
    campos = {k: b.get(k) for k in ("startSec", "endSec", "srcStart", "speed", "alpha",
                                     "posX", "posY", "scale", "keyframes", "mask")}
    bruto = json.dumps([VERSAO, str(src), st.st_size, st.st_mtime_ns, W, H, fps, campos],
                       sort_keys=True, default=str)
    return hashlib.sha1(bruto.encode()).hexdigest()[:16]


def _ler_quadros(src: Path, b: dict, bw: int, bh: int, fps: float, n: int, ffmpeg: str):
    """Quadros da fonte já no tamanho base da camada (bw x bh), como o render
    prepara um b-roll parado: `cover` + corte no centro, ou cada metade do
    lado-a-lado esticada para bw x bh. Rende (cor uint8 HxWx3, alpha float HxW)."""
    vel = min(10.0, max(0.1, _num(b.get("speed"), 1.0) or 1.0))
    ini = max(0.0, _num(b.get("srcStart"), 0.0))
    tempo = "" if abs(vel - 1.0) < 1e-3 else f"setpts=(PTS-STARTPTS)/{vel:.4f},"
    if b.get("alpha"):
        vf = (f"{tempo}fps={fps},split=2[a][b];[a]crop=iw/2:ih:0:0,scale={bw}:{bh}[c];"
              f"[b]crop=iw/2:ih:iw/2:0,scale={bw}:{bh}[m];[c][m]hstack=2")
        larg = 2 * bw
    else:
        vf = f"{tempo}fps={fps},scale={bw}:{bh}:force_original_aspect_ratio=increase,crop={bw}:{bh}"
        larg = bw
    cmd = [ffmpeg, "-v", "error"]
    if ini > 0:
        cmd += ["-ss", f"{ini:.3f}"]
    cmd += ["-i", str(src), "-filter_complex" if b.get("alpha") else "-vf", vf,
            "-frames:v", str(n), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    tam = larg * bh * 3
    ultimo = None
    lidos = 0
    try:
        while lidos < n:
            buf = p.stdout.read(tam)
            if len(buf) < tam:
                break
            q = np.frombuffer(buf, np.uint8).reshape(bh, larg, 3)
            if b.get("alpha"):
                ultimo = (q[:, :bw], q[:, bw:, 0].astype(np.float32) / 255.0)
            else:
                ultimo = (q, None)
            lidos += 1
            yield ultimo
    finally:
        p.stdout.close()
        p.wait()
    # fonte mais curta que o clipe: o overlay do render segura o último quadro
    while ultimo is not None and lidos < n:
        lidos += 1
        yield ultimo


def assar(b: dict, src: Path, W: int, H: int, fps: float, cache_dir: Path, ffmpeg: str,
          log=print) -> Path:
    """Grava (ou reaproveita) o b-roll animado como clipe cor|alpha WxH."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    destino = cache_dir / f"{_chave(b, src, W, H, fps)}.mp4"
    if destino.exists() and destino.stat().st_size > 0:
        log(f"  B-roll animado CACHE HIT: {b.get('id') or src.name}")
        return destino

    ini, fim = _num(b.get("startSec"), 0.0), _num(b.get("endSec"), 0.0)
    n = max(1, int(math.ceil((fim - ini) * fps - 1e-6)) + 1)
    # O quadro k do assado aparece no quadro de saída que vem logo depois de
    # `startSec + k/fps`; o preview calcula a pose no tempo DESSE quadro de
    # saída. `atraso` é essa diferença (menos de um quadro), igual para todos.
    atraso = (math.ceil(ini * fps - 1e-6) - ini * fps) / fps
    poses = [pose(b, k / fps + atraso) for k in range(n)]
    # lê a fonte já no tamanho da MAIOR escala do clipe: aumentar depois um
    # quadro pequeno borraria o zoom
    smax = max(1.0, max(p["scale"] for p in poses))
    bw, bh = max(2, int(round(W * smax))), max(2, int(round(H * smax)))
    tmp = destino.with_suffix(".tmp.mp4")
    enc = subprocess.Popen([ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                            "-s", f"{2 * W}x{H}", "-r", f"{fps}", "-i", "-",
                            "-c:v", "libx264", "-preset", "fast", "-crf", "14",
                            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(tmp)],
                           stdin=subprocess.PIPE)
    cor_q = np.zeros((H, W, 3), np.uint8)
    alfa_q = np.zeros((H, W), np.float32)
    feitos = 0
    try:
        for k, (cor, alfa) in enumerate(_ler_quadros(src, b, bw, bh, fps, n, ffmpeg)):
            ps = poses[k]
            lw, lh = max(2, int(round(W * ps["scale"]))), max(2, int(round(H * ps["scale"])))
            if (lw, lh) != (bw, bh):
                c = np.asarray(Image.fromarray(cor).resize((lw, lh), Image.BILINEAR))
                a = (np.asarray(Image.fromarray(alfa).resize((lw, lh), Image.BILINEAR))
                     if alfa is not None else None)
            else:
                c, a = cor, alfa
            if a is None:
                a = np.ones((lh, lw), np.float32)
            fm = fator_mascara(b, lh)
            if fm is not None:
                a = a * fm[:, None]
            # canto de cima da camada: escala em torno do centro + deslocamento
            x0 = int(round((W - lw) / 2.0 + ps["posX"]))
            y0 = int(round((H - lh) / 2.0 + ps["posY"]))
            cor_q[:] = 0
            alfa_q[:] = 0
            xa, ya, xb, yb = max(0, x0), max(0, y0), min(W, x0 + lw), min(H, y0 + lh)
            if xa < xb and ya < yb:
                cor_q[ya:yb, xa:xb] = c[ya - y0:yb - y0, xa - x0:xb - x0]
                alfa_q[ya:yb, xa:xb] = a[ya - y0:yb - y0, xa - x0:xb - x0]
            a8 = (np.clip(alfa_q, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
            enc.stdin.write(np.concatenate([cor_q, np.repeat(a8[..., None], 3, 2)], 1).tobytes())
            feitos += 1
    finally:
        enc.stdin.close()
        enc.wait()
    if enc.returncode != 0 or feitos == 0:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"falhou ao assar o b-roll animado {b.get('id') or src.name} "
                           f"({feitos} quadros, ffmpeg {enc.returncode})")
    tmp.replace(destino)
    log(f"  B-roll animado assado: {b.get('id') or src.name} ({feitos} quadros)")
    return destino


def assar_animados(cfg: dict, public: Path, cache_dir: Path, ffmpeg: str, log=print) -> dict:
    """Cópia do cfg com cada b-roll animado trocado pela camada assada."""
    brolls = cfg.get("brolls") or []
    if not any(animado(b) for b in brolls):
        return cfg
    W, H = int(cfg.get("width", 1920)), int(cfg.get("height", 1080))
    fps = float(cfg.get("fps", 30) or 30)
    novos = []
    for b in brolls:
        src = public / str(b.get("src") or "")
        if not animado(b) or not b.get("src") or not src.is_file():
            novos.append(b)
            continue
        feito = assar(b, src, W, H, fps, cache_dir, ffmpeg, log)
        nb = {k: v for k, v in b.items()
              if k not in ("keyframes", "mask", "posX", "posY", "scale", "srcStart", "speed")}
        # caminho absoluto: `PUBLIC / src` no render devolve ele mesmo
        nb.update(src=str(feito), alpha=True)
        novos.append(nb)
    return dict(cfg, brolls=novos)
