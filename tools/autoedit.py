# -*- coding: utf-8 -*-
"""AutoEdit: a parte pesada (transcrever e cortar) de um clique so.

    python tools/autoedit.py <edit_config.json> '{"transcrever": "auto", "pausas": true, "repeticoes": true}'

Imprime linhas {"progresso": 0..1, "etapa": "..."} enquanto roda e, no fim,
uma linha JSON com o resumo. As etapas criativas (legenda, zoom, som) nao
moram aqui: sao feitas no editor, em memoria, com Ctrl+Z — e so este lado
mexe em arquivo, porque cortar exige re-encodar o video.

Tempo: tudo aqui e no tempo do video ORIGINAL (o `_PRE_CORTES`, se ja houve
corte). E a mesma convencao da transcription.json e dos cutMarks; o mapa para
o video cortado e o `keepRanges` que o `cortes_track.aplicar` grava.
"""
import json
import math
import os
import re
import sys
import time
import unicodedata

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import cortes_track as ct  # noqa: E402

SR = 16000
PALAVRA_LONGA = 1.0      # s: palavra curta durando mais que isso esconde fala engolida
DB_SOM = -35             # inicio de palavra: primeiro trecho de 20 ms acima disto


def progresso(x, etapa):
    print(json.dumps({"progresso": round(max(0.0, min(1.0, x)), 3), "etapa": etapa}, ensure_ascii=False), flush=True)


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


def audio_de(video):
    """Audio mono 16 kHz em float (-1..1), direto do ffmpeg, sem arquivo."""
    import subprocess
    raw = subprocess.run([ct.FF, "-v", "error", "-i", video, "-vn", "-ac", "1", "-ar", str(SR),
                          "-f", "s16le", "-"], capture_output=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0


def db(a, t0, d):
    i, j = max(0, int(t0 * SR)), min(len(a), int((t0 + d) * SR))
    return -90.0 if j <= i else 20 * math.log10(max(float(np.abs(a[i:j]).max()), 1e-5))


def _palavras(modelo, a, t0=0.0):
    # Sem VAD: com ele o Whisper PULA palavras inteiras depois de silencio
    # (no ensaio de 2026-12-07 sumiu "A media" de "A media nao existe").
    segs, _ = modelo.transcribe(a, language="pt", word_timestamps=True, beam_size=5, vad_filter=False)
    return segs, t0


def transcrever(modelo, a, dur, aviso):
    """Segmentos com palavras, no formato da transcription.json."""
    segs, _ = _palavras(modelo, a)
    out = []
    for s in segs:
        ws = [{"start": round(w.start, 3), "end": round(w.end, 3), "text": w.word.strip()}
              for w in (s.words or []) if w.word.strip()]
        out.append({"start": round(s.start, 3), "end": round(s.end, 3), "text": s.text.strip(), "words": ws})
        aviso(s.end / max(dur, 0.1))
    return out


def refinar(modelo, a, segs):
    """Desfaz o que a transcricao do video inteiro esconde.

    1. Palavra curta durando 1 s ou mais quase sempre e fala engolida: a
       tentativa refeita vira uma palavra so ("para" de 2,2 s no ensaio, que
       escondia "A escola foi pensada" repetido). O trecho e retranscrito
       sozinho e as palavras dele entram no lugar.
    2. O inicio de cada palavra vai para onde o som de fato comeca. O Whisper
       as vezes poe o comeco dentro do silencio — e o corte de pausa, que
       termina 0,2 s antes da palavra, deixava o resto do silencio la.
    """
    refeitas = 0
    for seg in segs:
        novas, antes = [], refeitas
        ws = seg["words"]
        for k, w in enumerate(ws):
            longa = (w["end"] - w["start"]) >= PALAVRA_LONGA and len(norm(w["text"])) <= 8
            if not longa:
                novas.append(w)
                continue
            t0 = max(0.0, w["start"] - 0.05)
            t1 = min(len(a) / SR, w["end"] + 0.30)
            partes, _ = _palavras(modelo, a[int(t0 * SR):int(t1 * SR)])
            achadas = [{"start": round(t0 + p.start, 3), "end": round(t0 + p.end, 3), "text": p.word.strip()}
                       for s in partes for p in (s.words or []) if p.word.strip()]
            # so o que cai dentro da palavra longa; o resto ja esta nas vizinhas
            achadas = [p for p in achadas if w["start"] - 0.05 <= p["start"] < w["end"]]
            if len(achadas) <= 1:
                novas.append(w)
                continue
            fim = ws[k + 1]["start"] if k + 1 < len(ws) else w["end"]
            for p in achadas:
                p["end"] = round(min(p["end"], fim), 3)
            novas.extend(p for p in achadas if p["end"] > p["start"])
            refeitas += 1
        seg["words"] = novas
        if refeitas > antes and novas:
            seg["text"] = " ".join(p["text"] for p in novas)

    for seg in segs:
        for w in seg["words"]:
            t = w["start"]
            while t < w["end"] - 0.06 and db(a, t, 0.02) < DB_SOM:
                t += 0.02
            w["start"] = round(t, 3)
        if seg["words"]:
            seg["start"] = seg["words"][0]["start"]
    return refeitas


def repeticoes(words, minimo=3, folga=2, pausa_min=0.25):
    """Tentativas refeitas: a mesma sequencia de palavras dita de novo logo depois.

    `words` = [{"start","end","text"}] no tempo do original. Pede `minimo`
    palavras iguais em seguida (2 pegaria repeticao retorica, "eu quero..., eu
    quero..."), no maximo `folga` palavras abandonadas entre as duas, e uma
    pausa antes da segunda tentativa. Corta da primeira tentativa ate o
    comeco da segunda — o que fica e sempre a ultima tentativa.
    """
    n = [norm(w["text"]) for w in words]
    marcas, i = [], 0
    while i < len(words):
        achou = None
        for j in range(i + 1, min(len(words), i + minimo + folga + 12)):
            k = 0
            while j + k < len(words) and i + k < j and n[i + k] and n[i + k] == n[j + k]:
                k += 1
            if k < minimo or j - (i + k) > folga:
                continue
            if words[j]["start"] - words[j - 1]["end"] < pausa_min:
                continue
            if words[j]["start"] - words[i]["start"] > 12:
                continue
            achou = (j, k)
            break
        if not achou:
            i += 1
            continue
        j, k = achou
        antes = words[i - 1]["end"] + 0.10 if i > 0 else 0.0
        cs = max(antes, words[i]["start"] - 0.04)
        ce = words[j]["start"] - 0.08
        if ce - cs >= 0.30:
            marcas.append({"startSec": round(cs, 3), "endSec": round(ce, 3), "tipo": "repeticao",
                           "info": " ".join(w["text"] for w in words[i:j])})
        i = j
    return marcas


def juntar(*listas):
    """Uniao das marcas (tempo do original), sem sobreposicao."""
    todas = sorted((m for lst in listas for m in lst), key=lambda m: m["startSec"])
    out = []
    for m in todas:
        if out and m["startSec"] <= out[-1]["endSec"] + 0.05:
            ult = out[-1]
            ult["endSec"] = max(ult["endSec"], m["endSec"])
            if m.get("tipo") == "repeticao":
                ult["tipo"], ult["info"] = "repeticao", m.get("info", "")
            continue
        out.append(dict(m))
    for k, m in enumerate(out):
        m["id"] = f"cut{k:03d}"
        m.setdefault("tipo", "pausa")
        m.setdefault("info", "")
    return out


def preparar(cfg_path, pedido):
    t_ini = time.time()
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    pd = ct.proj_dir(cfg)
    video = os.path.join(ROOT, "public", cfg["videoSrc"])
    orig = ct.original_de(video)
    fonte = orig if os.path.exists(orig) else video
    dur = ct.duracao(fonte)
    trans_path = os.path.join(pd, "transcription.json")

    modo = pedido.get("transcrever", "auto")
    tem = False
    if os.path.exists(trans_path):
        try:
            atual = json.load(open(trans_path, encoding="utf-8"))
            tem = isinstance(atual, list) and any(s.get("words") for s in atual)
        except (OSError, ValueError):
            tem = False
    cortar = bool(pedido.get("pausas") or pedido.get("repeticoes"))
    precisa = modo == "sempre" or (modo == "auto" and not tem) or (cortar and modo != "nunca" and not tem)

    resumo = {"ok": True, "transcricao": None, "cortes": [], "aplicado": None}
    a = None
    if precisa or cortar:
        progresso(0.02, "Lendo o audio")
        a = audio_de(fonte)

    if precisa:
        progresso(0.04, "Carregando o modelo de fala")
        modelo, onde = ct.whisper()
        segs = transcrever(modelo, a, dur, lambda x: progresso(0.05 + 0.6 * x, "Transcrevendo"))
        progresso(0.66, "Conferindo palavras engolidas")
        refeitas = refinar(modelo, a, segs)
        with open(trans_path, "w", encoding="utf-8") as f:
            json.dump(segs, f, ensure_ascii=False, indent=1)
        resumo["transcricao"] = {"segmentos": len(segs), "palavras": sum(len(s["words"]) for s in segs),
                                 "refeitas": refeitas, "onde": onde, "de": os.path.basename(fonte)}
    else:
        segs = json.load(open(trans_path, encoding="utf-8")) if tem else []

    if not cortar:
        progresso(1.0, "Pronto")
        resumo["segundos"] = round(time.time() - t_ini, 1)
        return resumo

    progresso(0.75, "Procurando pausas e repeticoes")
    words = [w for s in segs for w in (s.get("words") or [])]
    pares = [(w["start"], w["end"]) for w in words]
    marcas_p = ct.pausas(pares, (np.abs(a) * 32768).astype(np.int32), SR, dur) if pedido.get("pausas") else []
    marcas_r = repeticoes(words) if pedido.get("repeticoes") else []
    # o que ja foi cortado antes continua cortado: o AutoEdit soma, nao desfaz
    ja = [{"startSec": float(m["startSec"]), "endSec": float(m["endSec"]), "tipo": "pausa", "info": "anterior"}
          for m in cfg.get("appliedCutMarks", [])]
    marcas = juntar(ja, marcas_p, marcas_r)
    novas = [m for m in juntar(marcas_p, marcas_r)]
    resumo["cortes"] = novas
    if not novas:
        progresso(1.0, "Nada para cortar")
        resumo["segundos"] = round(time.time() - t_ini, 1)
        return resumo

    cfg["cutMarks"] = marcas
    ct.gravar_cfg(cfg, cfg_path)
    progresso(0.85, "Cortando o video")
    r = ct.aplicar(cfg_path)
    if r.get("error"):
        raise RuntimeError(r["error"])
    resumo["aplicado"] = r
    resumo["removido"] = round(sum(m["endSec"] - m["startSec"] for m in novas), 2)
    progresso(1.0, "Pronto")
    resumo["segundos"] = round(time.time() - t_ini, 1)
    return resumo


if __name__ == "__main__":
    try:
        pedido = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
        print(json.dumps(preparar(sys.argv[1], pedido), ensure_ascii=False))
    except Exception as e:  # o servidor mostra a mensagem; o traceback vai pro log
        import traceback
        traceback.print_exc()
        print(json.dumps({"ok": False, "erro": str(e)}, ensure_ascii=False))
