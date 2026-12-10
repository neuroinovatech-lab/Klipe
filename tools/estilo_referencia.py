# -*- coding: utf-8 -*-
"""Mede o estilo de um video ja editado (a referencia do "copiar estilo").

    python tools/estilo_referencia.py <video> <pasta_saida>

Tudo aqui e local e de graca: ffmpeg + numpy, sem modelo nenhum. Mede o que
da para medir com certeza em numero:

  - cortes, e se cada um troca a imagem ou so aproxima o mesmo plano (zoom
    digital), com o quanto aproxima e para onde;
  - flashes de luz (o quadro clareia e volta em menos de 1 s);
  - trechos em preto e branco;
  - som: se ha musica por baixo da fala e pancadas graves.

O que pede olho (a legenda: fonte, cor, altura, quantas palavras) nao sai
daqui: o servidor manda as folhas de quadros que este script grava para o
Claude ler. Sem o Claude, o AutoEdit copia so o que foi medido.

Imprime linhas {"progresso": 0..1, "etapa": "..."} e, no fim, uma linha JSON
com as medidas (a mesma que fica em <pasta_saida>/medidas.json).
"""
import json
import math
import os
import subprocess
import sys

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from motioncore.ffbin import ffmpeg as _ffmpeg, ffprobe as _ffprobe  # noqa: E402

FF, FFPROBE = _ffmpeg(), _ffprobe()

MAX_SEG = 180.0          # so os primeiros 3 min: estilo de reel aparece logo
FPS_V = 10               # quadros por segundo da analise de imagem
LV, AV = 72, 128         # quadro pequeno da analise (largura, altura)
SR = 16000
JAN = 0.05               # janela do audio (s)


def progresso(x, etapa):
    print(json.dumps({"progresso": round(max(0.0, min(1.0, x)), 3), "etapa": etapa},
                     ensure_ascii=False), flush=True)


def r2(x):
    return round(float(x), 2)


# ── o arquivo ───────────────────────────────────────────────────────────

def info(video):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries",
                        "format=duration:stream=codec_type,width,height,avg_frame_rate",
                        "-of", "json", video], capture_output=True, text=True)
    d = json.loads(r.stdout or "{}")
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), None)
    if not v:
        raise ValueError("O arquivo não tem vídeo.")
    num, _, den = str(v.get("avg_frame_rate", "30/1")).partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 30.0
    return {"duracao": r2(float(d.get("format", {}).get("duration", 0) or 0)),
            "largura": int(v.get("width", 0)), "altura": int(v.get("height", 0)),
            "fps": r2(fps),
            "audio": any(s.get("codec_type") == "audio" for s in d.get("streams", []))}


def quadros(video, dur):
    """Quadros pequenos em RGB, FPS_V por segundo: (n, AV, LV, 3) uint8."""
    raw = subprocess.run([FF, "-v", "error", "-t", str(dur), "-i", video,
                          "-vf", f"fps={FPS_V},scale={LV}:{AV}:flags=area",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True).stdout
    n = len(raw) // (LV * AV * 3)
    return np.frombuffer(raw[:n * LV * AV * 3], np.uint8).reshape(n, AV, LV, 3)


def audio(video, dur):
    raw = subprocess.run([FF, "-v", "error", "-t", str(dur), "-i", video, "-vn", "-ac", "1",
                          "-ar", str(SR), "-f", "s16le", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


# ── imagem ──────────────────────────────────────────────────────────────

def luma(q):
    q = q.astype(np.float32)
    return 0.299 * q[..., 0] + 0.587 * q[..., 1] + 0.114 * q[..., 2]


def saturacao(q):
    q = q.astype(np.float32)
    return (q.max(axis=-1) - q.min(axis=-1)).mean(axis=(1, 2))


def flashes(brilho):
    """Janelas [a, b) (em quadros) em que o quadro clareia muito e volta.

    Flash e luz POR CIMA do video: o brilho medio sobe bem acima do que vinha
    antes e do que vem depois, e dura menos de 1 s. Um corte para uma cena
    clara sobe e fica — nao e flash.
    """
    n, out, i = len(brilho), [], 0
    lado = FPS_V  # 1 s de cada lado
    while i < n:
        antes = np.median(brilho[max(0, i - lado):max(1, i - 2)]) if i > 2 else brilho[0]
        if brilho[i] - antes > 28:
            j = i
            while j < n and brilho[j] - antes > 14 and j - i < FPS_V * 1.2:
                j += 1
            depois = np.median(brilho[j:j + lado]) if j < n else brilho[-1]
            pico = brilho[i:j].max()
            if j - i <= FPS_V and pico - depois > 28:
                out.append((max(0, i - 1), j))
                i = j + 1
                continue
        i += 1
    return out


def cortes(q, dentro_flash):
    """Indices dos quadros onde a imagem muda de uma vez (o primeiro quadro novo)."""
    g = luma(q)
    dif = np.abs(np.diff(g, axis=0)).mean(axis=(1, 2))   # dif[i] = quadro i+1 vs i
    out = []
    for i in range(len(dif)):
        k = i + 1
        if dentro_flash[k] or dentro_flash[i]:
            continue
        viz = np.concatenate([dif[max(0, i - 8):i], dif[i + 1:i + 9]])
        base = np.median(viz) if len(viz) else 0
        if dif[i] > max(10.0, 4.0 * base) and (not out or k - out[-1] >= FPS_V * 0.3):
            out.append(k)
    return out


def _escalar(img, s, oy):
    """Recorte 1/s do quadro (centro horizontal, `oy` = fracao vertical do
    ponto fixo, 0 = topo) ampliado de volta ao tamanho original."""
    from PIL import Image
    h, w = img.shape[:2]
    cw, ch = w / s, h / s
    x0 = (w - cw) / 2
    y0 = oy * (h - ch)
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
    return np.asarray(im.resize((w, h), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch)), np.float32)


def aproximacao(aberto, fechado):
    """Quanto `fechado` e o `aberto` ampliado: (escala, oy, erro relativo).

    Busca a escala e a altura do ponto fixo que melhor transformam um no outro.
    Erro relativo = erro da melhor escala / erro sem escala nenhuma: bem abaixo
    de 1 quer dizer que e o MESMO plano aproximado.
    """
    g0, g1 = luma(aberto[None])[0], luma(fechado[None])[0]
    e0 = float(np.mean((g0 - g1) ** 2)) + 1e-6
    melhor = (1.0, 0.5, 1.0)
    for s in np.arange(1.06, 1.85, 0.04):
        for oy in (0.0, 0.15, 0.3, 0.45, 0.6):
            e = float(np.mean((luma(_escalar(aberto, s, oy)[None])[0] - g1) ** 2)) / e0
            if e < melhor[2]:
                melhor = (float(s), oy, e)
    return melhor


def planos(q, fl, cs):
    """Os trechos entre cortes/flashes e como cada um entra."""
    n = len(q)
    marcas = sorted({0, n} | set(cs) | {b for a, b in fl})
    sat = saturacao(q)
    sat_geral = float(np.median(sat))
    out = []
    for a, b in zip(marcas[:-1], marcas[1:]):
        if b - a < 2:
            continue
        flash = next(((fa, fb) for fa, fb in fl if fb == a), None)
        if flash:  # o trecho comeca onde a luz acaba; a imagem sob a luz e do trecho
            a0 = flash[0]
        else:
            a0 = a
        out.append({"a": a, "b": b, "a0": a0, "entrada": "flash" if flash else ("corte" if a else "inicio"),
                    "pb": bool(sat_geral > 18 and float(np.median(sat[a:b])) < 6)})
    # como cada um se liga ao anterior
    for p, prox in zip(out[:-1], out[1:]):
        fim_ant = q[max(p["a"], p["b"] - 3 if prox["entrada"] == "corte" else (prox["a0"] - 3)):
                    (p["b"] if prox["entrada"] == "corte" else prox["a0"])]
        ini_nov = q[prox["a"]:min(prox["b"], prox["a"] + 3)]
        if not len(fim_ant) or not len(ini_nov):
            prox["relacao"] = "troca"
            continue
        A = fim_ant.astype(np.float32).mean(axis=0)
        B = ini_nov.astype(np.float32).mean(axis=0)
        # flash por cima do mesmo plano, sem corte: a imagem continua
        if float(np.mean((luma(A[None])[0] - luma(B[None])[0]) ** 2)) < 40:
            prox["relacao"] = "continua"
            continue
        s1, oy1, e1 = aproximacao(A, B)   # o novo e o anterior ampliado?
        s2, oy2, e2 = aproximacao(B, A)   # o anterior e o novo ampliado?
        if min(e1, e2) < 0.45:
            prox["relacao"] = "aproxima" if e1 <= e2 else "afasta"
            prox["escala"] = r2(s1 if e1 <= e2 else s2)
            prox["origemY"] = round(100 * (oy1 if e1 <= e2 else oy2))
        else:
            prox["relacao"] = "troca"
    return out


# ── som ─────────────────────────────────────────────────────────────────

def bandas(a):
    """dB por janela de JAN s: total, grave (<150 Hz) e chiado (2–8 kHz)."""
    n = int(JAN * SR)
    k = len(a) // n
    if k < 4:
        return None
    fr = a[:k * n].reshape(k, n) * np.hanning(n)
    esp = np.abs(np.fft.rfft(fr, axis=1)) ** 2
    f = np.fft.rfftfreq(n, 1 / SR)
    db = lambda m: 10 * np.log10(esp[:, m].sum(axis=1) + 1e-10)
    return db(slice(None)), db(f < 150), db((f >= 2000) & (f <= 8000)), esp, f


def som(a):
    """Musica por baixo da fala e pancadas graves.

    Musica: nas janelas mais baixas (entre as palavras) o som cai uns 27 dB
    abaixo da voz quando nao ha nada por baixo; com um tapete de musica cai so
    uns 20. Silencio digital (trecho mudo de verdade) fica fora da conta.

    Pancada grave: o grave (<90 Hz) vira o som dominante por pelo menos
    0,15 s, sobe uns 20 dB de uma vez e cai de novo — um golpe, nao o baixo
    continuo de uma musica nem o "p" de uma palavra.

    Whoosh nao e medido: o chiado dele se confunde com o "s" e o "x" da fala,
    e nos reels de calibragem dava mais falso que verdadeiro.
    """
    b = bandas(a)
    if b is None:
        return {"tem": False}
    tot, _grave, _chiado, esp, f = b
    vivas = tot[tot > -60]
    if len(vivas) < 20:
        return {"tem": False}
    voz = float(np.percentile(vivas, 90))
    queda = voz - float(np.percentile(vivas, 12))
    sub = 10 * np.log10(esp[:, f < 90].sum(axis=1) + 1e-10)
    pancadas, i = [], 0
    while i < len(sub):
        j = slice(i, i + 3)
        if (sub[j] > voz - 6).all() and (sub[j] >= tot[j] - 4).all():
            pk = i + int(np.argmax(sub[i:i + 6]))
            p = sub[pk]
            base = max(float(sub[max(0, pk - 8):pk].min()) if pk else p, voz - 45)
            depois = float(sub[pk + 1:pk + 13].min()) if pk + 1 < len(sub) else p
            if p - base > 20 and p - depois > 15 and (not pancadas or pk * JAN - pancadas[-1] > 1.5):
                pancadas.append(r2(pk * JAN))
            i = pk + 10
            continue
        i += 1
    return {"tem": True, "queda_db": r2(queda), "musica": bool(queda < 23.5), "pancadas": pancadas}


# ── folhas para o Claude ────────────────────────────────────────────────

def folhas(video, dur, pasta, por_folha=12, colunas=4):
    """Quadros com o tempo escrito, em folhas de 4x3, mais 2 quadros grandes."""
    from PIL import Image, ImageDraw
    passo = max(1.0, dur / 48.0)
    ts = [round(t, 2) for t in np.arange(0.5, dur, passo)]
    cw, ch = 270, 480
    nomes = []
    for k in range(0, len(ts), por_folha):
        grupo = ts[k:k + por_folha]
        linhas = math.ceil(len(grupo) / colunas)
        folha = Image.new("RGB", (cw * colunas, ch * linhas), (20, 20, 20))
        for j, t in enumerate(grupo):
            img = _quadro(video, t, cw, ch)
            if img is None:
                continue
            d = ImageDraw.Draw(img)
            d.rectangle((0, 0, 74, 22), fill=(0, 0, 0))
            d.text((5, 5), f"{t:5.1f} s", fill=(255, 255, 0))
            folha.paste(img, ((j % colunas) * cw, (j // colunas) * ch))
        nome = f"folha-{k // por_folha + 1}.jpg"
        folha.save(os.path.join(pasta, nome), quality=82)
        nomes.append(nome)
    for i, frac in enumerate((0.3, 0.62)):
        img = _quadro(video, dur * frac, 540, 960)
        if img is not None:
            nome = f"quadro-{i + 1}.jpg"
            img.save(os.path.join(pasta, nome), quality=85)
            nomes.append(nome)
    return nomes


def _quadro(video, t, w, h):
    from PIL import Image
    raw = subprocess.run([FF, "-v", "error", "-ss", str(t), "-i", video, "-frames:v", "1",
                          "-vf", f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    if len(raw) < w * h * 3:
        return None
    return Image.frombuffer("RGB", (w, h), raw[:w * h * 3])


# ── tudo junto ──────────────────────────────────────────────────────────

def medir(video, pasta):
    os.makedirs(pasta, exist_ok=True)
    progresso(0.02, "Lendo o vídeo de referência")
    inf = info(video)
    dur = min(inf["duracao"], MAX_SEG)
    q = quadros(video, dur)
    progresso(0.25, "Procurando cortes e flashes")
    br = luma(q).mean(axis=(1, 2))
    fl = flashes(br)
    dentro = np.zeros(len(q) + 1, bool)
    for a, b in fl:
        dentro[a:b + 1] = True
    cs = cortes(q, dentro)
    progresso(0.45, "Vendo se cada corte troca a imagem ou só aproxima")
    ps = planos(q, fl, cs)
    t = lambda k: r2(k / FPS_V)
    viradas = [p for p in ps if p["entrada"] != "inicio"]
    aprox = [p for p in viradas if p.get("relacao") in ("aproxima", "afasta")]
    duracoes = [(p["b"] - p["a"]) / FPS_V for p in ps]
    progresso(0.6, "Ouvindo o som")
    a = audio(video, dur) if inf["audio"] else np.zeros(0, np.float32)
    s = som(a) if len(a) else {"tem": False}
    progresso(0.75, "Separando quadros para ler a legenda")
    nomes = folhas(video, dur, pasta)
    medidas = {
        "versao": 1,
        "arquivo": os.path.basename(video),
        **inf,
        "analisado": r2(dur),
        "planos": [{"ini": t(p["a"]), "fim": t(p["b"]), "entrada": p["entrada"],
                    **({"relacao": p["relacao"]} if "relacao" in p else {}),
                    **({"escala": p["escala"], "origemY": p["origemY"]} if "escala" in p else {}),
                    **({"pb": True} if p["pb"] else {})} for p in ps],
        "ritmo": {
            "viradas": len(viradas),
            "por_minuto": r2(len(viradas) / dur * 60) if dur else 0,
            "plano_mediano": r2(float(np.median(duracoes))) if duracoes else 0,
            "aproximacoes": len(aprox),
            "escala_aprox": r2(float(np.median([p["escala"] for p in aprox]))) if aprox else None,
            "origemY": int(np.median([p["origemY"] for p in aprox])) if aprox else None,
            "trocas": sum(1 for p in viradas if p.get("relacao") == "troca"),
        },
        "flashes": [{"ini": t(a0), "fim": t(b0)} for a0, b0 in fl],
        "pb": [{"ini": t(p["a"]), "fim": t(p["b"])} for p in ps if p["pb"]],
        "som": s,
        "folhas": nomes,
    }
    with open(os.path.join(pasta, "medidas.json"), "w", encoding="utf-8") as fh:
        json.dump(medidas, fh, ensure_ascii=False, indent=1)
    progresso(1.0, "Medido")
    return medidas


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    try:
        print(json.dumps(medir(sys.argv[1], sys.argv[2]), ensure_ascii=False), flush=True)
    except Exception as e:  # noqa: BLE001 — a mensagem vai para a pessoa
        print(json.dumps({"ok": False, "erro": str(e)}, ensure_ascii=False), flush=True)
        sys.exit(1)
