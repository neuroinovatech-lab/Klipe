"""
efeito_fonte.py — diz a um título `efeito` qual vídeo, qual máscara e qual
segundo ele cobre.

O estilo `efeito` desenha o próprio vídeo (zoom, tremor, fundo trocado, coisa
passando atrás da pessoa). Só que o preview e o render ancoram todo título em
t=0 e não passam o projeto adiante — de propósito, pra o cache de título não
depender da posição. Pro efeito isso não serve: mover o item muda o que ele
mostra. Então a informação vai DENTRO do título, em `opcoes._fonte`, e entra no
hash do cache como qualquer outro campo: mover o item ou trocar o vídeo assa de
novo, sozinho.

Uma função só, chamada pelo preview (preview_server) e pelo render
(forge_render), pra os dois montarem o mesmo `_fonte` e o mesmo hash.

O tempo da timeline é o tempo do vídeo principal no Klipe (os cortes são
reaplicados num arquivo novo), então o início do item já é o segundo do vídeo.
"""
from __future__ import annotations

from pathlib import Path

ESTILO = "efeito"
# máscara da pessoa em tons de cinza ao lado do vídeo (0 = fundo, 255 = pessoa)
MASCARA_PADRAO = "mascara.mp4"
# Suba quando mudar o desenho de algum efeito (motioncore/efeitos/).
VERSAO_DESENHO = 9


# Tipos que leem o recorte da pessoa. Os outros desenham por cima do video
# sem saber onde ela esta e funcionam sem recorte.
PRECISA_PESSOA = frozenset({
    "manchetes", "atravessa", "vertigem", "tela_verde", "zoom_digital", "recorte_papel",
    "orbita", "quebra_moldura", "rabisco", "adesivo", "profundidade",
})


def recortes(config: dict | None, publico: Path, a0: float = float("-inf"), a1: float = float("inf"),
             lista_ui: list | None = None) -> list[dict]:
    """Os arquivos de recorte da pessoa que valem entre os segundos a0 e a1 do
    video, nesta ordem de preferencia:

    1. `mascara.mp4` na pasta do video (preto e branco, o video inteiro);
    2. `efeitoMascaras` do config: recortes do Klipe (MediaPipe, cor | mascara
       lado a lado), cada um com o trecho do video que cobre. Sao gerados por
       skills/klipe-editor/scripts/recorte_pessoa.py. O player manda a lista do
       estado em `lista_ui` (vale antes de salvar); o render le do config;
    3. `personMaskSrc` do antigo "Gerar Mask RVM" (WebM com alfa, um trecho).
    """
    cfg = config or {}
    video = cfg.get("videoSrc") or ""
    if not video:
        return []
    cand = (publico / video).parent / MASCARA_PADRAO
    if cand.is_file():
        return [{"src": str(Path(video).parent / MASCARA_PADRAO).replace("\\", "/"),
                 "desde": 0.0, "ate": None, "modo": "cinza"}]
    lista = lista_ui if isinstance(lista_ui, list) else (cfg.get("efeitoMascaras") or [])
    saida = []
    for m in lista:
        try:
            src, d0, d1 = m.get("src") or "", float(m["startSec"]), float(m["endSec"])
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
        if src and d1 > a0 and d0 < a1 and (publico / src).is_file():
            saida.append({"src": src, "desde": round(d0, 6), "ate": round(d1, 6), "modo": "lado"})
    if saida:
        return saida
    pm = cfg.get("personMaskSrc") or ""
    if pm.lower().endswith(".webm") and (publico / pm).is_file():
        rg = cfg.get("personMaskRange") or {}
        d0 = float(rg.get("startSec") or 0.0)
        d1 = rg.get("endSec")
        if (d1 is None or float(d1) > a0) and d0 < a1:
            return [{"src": pm, "desde": d0, "ate": d1, "modo": "alfa"}]
    return []


def falta_recorte(title: dict, config: dict | None, publico: Path, folga: float = 0.05) -> list[tuple[float, float]]:
    """Trechos do item que precisam do recorte da pessoa e nao tem nenhum.
    Lista vazia = tudo coberto (ou o tipo nao precisa de recorte)."""
    tipo = str(((title or {}).get("opcoes") or {}).get("tipo") or "")
    if (title or {}).get("style") != ESTILO or tipo not in PRECISA_PESSOA:
        return []
    a, b = float(title.get("startSec") or 0.0), float(title.get("endSec") or 0.0)
    faltam, t = [], a
    trechos = sorted(((r["desde"], float("inf") if r["ate"] is None else float(r["ate"]))
                      for r in recortes(config, publico, a, b)))
    for d0, d1 in trechos:
        if d0 > t + folga:
            faltam.append((t, min(d0, b)))
        t = max(t, d1)
        if t >= b - folga:
            break
    if t < b - folga:
        faltam.append((t, b))
    return [(round(x, 3), round(y, 3)) for x, y in faltam if y - x > folga]


def injetar(title: dict, config: dict | None, publico: Path) -> dict:
    """Devolve uma cópia do título com `opcoes._fonte` preenchido.

    `opcoes._inicio`, quando vem do player, vale mais que `startSec`: no quadro
    parado o player manda o título já ancorado em 0.
    """
    if (title or {}).get("style") != ESTILO:
        return title
    t = dict(title)
    opc = dict(t.get("opcoes") or {})
    inicio = opc.pop("_inicio", None)
    if inicio is None:
        inicio = t.get("startSec") or 0.0
    cfg = config or {}
    lista_ui = opc.pop("_mascaras", None)
    dur = max(0.0, float(t.get("endSec") or 0.0) - float(t.get("startSec") or 0.0))
    # so entra o recorte que encosta no item: gerar o de outro trecho nao
    # refaz a previa deste
    mascaras = recortes(cfg, publico, float(inicio) - 3.0, float(inicio) + dur + 3.0, lista_ui)
    total = cfg.get("videoDuration")
    opc["_fonte"] = {"video": cfg.get("videoSrc") or "", "mascaras": mascaras,
                     "inicio": round(float(inicio), 3),
                     "total": round(float(total), 3) if total else None,
                     # versao do desenho: entra na chave do cache da previa e do
                     # render, entao mudar o codigo de um efeito refaz o que ja
                     # estava assado (o spec do item, sozinho, nao muda)
                     "v": VERSAO_DESENHO}
    t["opcoes"] = opc
    return t


def injetar_de_arquivo(title: dict, config_path: str | None, publico: Path) -> dict:
    """Mesma coisa, lendo o edit_config.json salvo (o preview so recebe o caminho)."""
    if (title or {}).get("style") != ESTILO:
        return title
    cfg = {}
    if config_path:
        try:
            import json
            cfg = json.loads(Path(config_path).read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    return injetar(title, cfg, publico)
