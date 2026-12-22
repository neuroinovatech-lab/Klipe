"""Tempos em segundos. A janela [inicio, fim) usa o relógio do projeto."""
import math
from pathlib import Path

FAIXAS = ("videoClips", "audioRegions", "captions", "titles", "zooms", "shapes",
          "sfx", "musicTracks", "brolls")
MIDIA = ("sfx", "musicTracks", "brolls")


def numero(valor, campo):
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        raise ValueError(f"{campo} inválido")
    return valor


def intervalo(item, faixa, i, duracao):
    nome = f"{faixa} #{i}"
    if not isinstance(item, dict):
        raise ValueError(f"{nome} inválido")
    a = numero(item.get("startSec", 0), nome + " início")
    b = numero(item.get("endSec", duracao), nome + " fim")
    if b <= a:
        raise ValueError(f"{nome} intervalo inválido [{a}, {b}]")
    return a, b


def validar_render(cfg, public):
    """Falhar antes dos processos caros, com o nome da faixa e do item."""
    dur = numero(cfg.get("videoDuration"), "duração")
    if dur <= 0 or numero(cfg.get("fps", 30), "fps") <= 0:
        raise ValueError("Duração e fps precisam ser positivos")

    def existe(src, nome):
        if not isinstance(src, str) or not src or not (Path(public) / src).is_file():
            raise ValueError(f"{nome} sem mídia local válida: {src}")

    existe(cfg.get("videoSrc"), "Vídeo principal")
    for faixa in FAIXAS:
        itens = cfg.get(faixa, [])
        if not isinstance(itens, list):
            raise ValueError(f"{faixa} precisa ser uma lista")
        for i, item in enumerate(itens, 1):
            intervalo(item, faixa, i, dur)
            if faixa in MIDIA:
                nome = f"{faixa} #{i}"
                existe(item.get("src"), nome)
                if numero(item.get("srcStart", 0), nome + " entrada") < 0:
                    raise ValueError(nome + " entrada negativa")


def recortar(item, faixa, a, b, inicio, fim):
    entrada, saida = max(a, inicio), min(b, fim)
    if saida <= entrada:
        return None
    novo = dict(item, startSec=round(entrada-inicio, 6), endSec=round(saida-inicio, 6))
    if novo["endSec"] <= novo["startSec"]:
        return None
    salto = entrada - a
    if faixa in MIDIA:
        if salto:
            vel = min(10, max(.1, item.get("speed") or 1)) if faixa == "brolls" else 1
            novo["srcStart"] = round((item.get("srcStart") or 0) + salto * vel, 6)
            if faixa == "brolls" and item.get("keyframes"):
                # Pontos anteriores a zero preservam a curva que atravessa o corte.
                novo["keyframes"] = {
                    k: [[round(p[0]-salto, 6), *p[1:]] for p in pontos]
                    for k, pontos in item["keyframes"].items() if isinstance(pontos, list)
                }
        for k, delta in (("fadeIn", salto), ("fadeOut", b-saida)):
            if delta and item.get(k):
                novo[k] = max(0, round(item[k]-delta, 6))
    if isinstance(item.get("words"), list):
        novo["words"] = [dict(w, start=round(max(w["start"], entrada)-inicio, 6),
                              end=round(min(w["end"], saida)-inicio, 6))
                         for w in item["words"]
                         if min(w["end"], saida) > max(w["start"], entrada)]
    return novo


def derivar(cfg, inicio, fim, ajustes=None):
    dur = numero(cfg["videoDuration"], "duração")
    fps = numero(cfg.get("fps", 30), "fps")
    numero(inicio, "início")
    numero(fim, "fim")
    if fps <= 0 or not 0 <= inicio < fim <= dur + .000001 or (fim-inicio)*fps < .999999:
        raise ValueError(f"Corte [{inicio}, {fim}] fora de 0–{dur}s ou menor que um quadro")
    ajustes = ajustes or {}
    novo = dict(cfg, videoDuration=round(fim-inicio, 6), width=1080, height=1920, aspectRatio="9:16", shortsClips=[])
    vertical = ajustes.get("verticalDraft", False)
    if vertical:
        for key in ("efeitoMascaras", "personMaskRange", "personMaskSrc", "personMaskFeather",
                    "keepRanges", "cutMarks", "brollTracks", "trackZOrders", "transitions",
                    "videoPosX", "videoPosY", "videoRotation", "videoBaseScale", "videoOpacity"):
            novo.pop(key, None)
        novo.update(showProgressBar=False, captionX=0, captionY=0, captionStyle="words")
    for mascara in (() if vertical else ("efeitoMascaras", "personMaskRange")):
        lista = cfg.get(mascara)
        if not lista:
            continue
        plural = mascara == "efeitoMascaras"
        trechos = []
        for m in lista if plural else [lista]:
            a, b = m.get("startSec", 0), m.get("endSec")
            if a < fim and (b is None or b > inicio):
                # Um início negativo conserva o deslocamento dentro da máscara.
                trechos.append(dict(m, startSec=a-inicio, endSec=None if b is None else b-inicio))
        if plural:
            novo[mascara] = trechos
        elif trechos:
            novo[mascara] = trechos[0]
        else:
            novo.pop("personMaskSrc", None)
            novo.pop(mascara, None)
    chaves = dict(titles="titleObjects", brolls="brollObjects", zooms="zoomObjects",
                  captions="_splitCaptions", musicTracks="musicObjects", sfx="sfxObjects")
    for faixa in FAIXAS:
        itens = ajustes.get(chaves.get(faixa))
        if itens is None:
            herdar = not vertical or faixa in ("videoClips", "captions", "audioRegions")
            itens = (cfg.get(faixa) or []) if herdar else []
        novo[faixa] = []
        for i, item in enumerate(itens, 1):
            a, b = intervalo(item, faixa, i, dur)
            trecho = recortar(item, faixa, a, b, inicio, fim)
            if trecho is not None:
                if vertical and faixa == "videoClips":
                    # A fonte já é reenquadrada pelo player ou por fonte_vertical.
                    campos = ("id", "startSec", "endSec", "cameraLut", "lutMix", "cameraGrade",
                              "lutLayers", "cameraGroup", "volume", "muted", "colorCorrection", "advancedGrade")
                    trecho = {k: trecho[k] for k in campos if k in trecho}
                elif vertical and faixa == "captions" and "_splitCaptions" not in ajustes:
                    trecho = {k: trecho[k] for k in ("startSec", "endSec", "text", "words") if k in trecho}
                    if item.get("words"):
                        txt = " ".join(w.get("text") or w.get("word") or "" for w in trecho["words"]).strip()
                        if not trecho["words"]:
                            continue
                        if txt:
                            trecho["text"] = txt
                novo[faixa].append(trecho)
    for campo in ("Style","Font","FontSize","Color","HighlightColor","Bg","MaxLines","Karaoke","X","Y"):
        valor = ajustes.get("_caption" + campo)
        if valor is not None:
            novo["caption" + campo] = valor
    if vertical:
        novo["showCaptions"] = bool(novo["captions"])
    return novo

if __name__ == "__main__":
    import json
    import sys
    pedido = json.loads(sys.stdin.buffer.read())
    print(json.dumps(derivar(pedido["projeto"], pedido["inicio"], pedido["fim"], pedido["ajustes"])))
