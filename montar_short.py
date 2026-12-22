#!/usr/bin/env python
"""montar_short.py — recorta um trecho e devolve um short 9:16, no MotionCore.

Uma sequência vertical editada segue direto para o MotionCore.
Para um rascunho, o recorte usa faceX e faceY, a fala e a cor da aula.
Títulos, movimentos, imagens de apoio e sons pertencem ao Short.

Uso:
    python montar_short.py <config.json> --inicio 12.5 --fim 45.0 \\
        --saida short_01.mp4 [--face-x 50 --face-y 35] \\
        [--gancho "TEXTO GRANDE"] [--topo "faixa inferior"]
"""
from __future__ import annotations

from timeline_short import derivar, validar_render
import argparse
import hashlib
import os
import uuid
import json
import subprocess
import sys
from pathlib import Path

from motioncore.ffbin import ffmpeg as _ffmpeg, ffprobe as _ffprobe

RAIZ = Path(__file__).resolve().parent
PUBLIC = RAIZ / "public"
FFMPEG = _ffmpeg()
FFPROBE = _ffprobe()

LARGURA, ALTURA = 1080, 1920


def _dimensoes(caminho: Path) -> tuple[int, int]:
    """Mede o video em vez de confiar no config: o config diz o tamanho da
    COMPOSICAO, que nem sempre e o do arquivo de origem."""
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", str(caminho)],
        capture_output=True, text=True)
    w, h = r.stdout.strip().split("x")[:2]
    return int(w), int(h)


def _recorta(origem: Path, destino: Path, inicio: float, dur: float,
             face_x: float, face_y: float) -> None:
    lw, lh = _dimensoes(origem)
    alvo = LARGURA / ALTURA          # 0.5625

    if abs(lw / lh - alvo) < 0.01:
        vf = f"scale={LARGURA}:{ALTURA}"
    else:
        # a maior janela 9:16 que cabe, deslocada para o rosto
        cw = min(lw, int(lh * alvo))
        ch = min(lh, int(cw / alvo))
        cx = max(0, min(lw - cw, int(lw * face_x / 100 - cw / 2)))
        cy = max(0, min(lh - ch, int(lh * face_y / 100 - ch / 2)))
        vf = f"crop={cw}:{ch}:{cx}:{cy},scale={LARGURA}:{ALTURA}"

    # -ss ANTES do -i busca por keyframe (rapido) e o -ss depois refina; os dois
    # juntos dao corte exato sem reler o arquivo desde o comeco.
    cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
           "-ss", f"{max(0, inicio - 2):.3f}", "-i", str(origem),
           "-ss", f"{min(2, inicio):.3f}", "-t", f"{dur:.3f}",
           "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
           "-c:a", "aac", "-b:a", "192k", str(destino)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not destino.exists():
        raise RuntimeError(f"corte falhou: {r.stderr[-400:]}")


def fonte_vertical(origem, pasta, inicio, dur, x, y):
    """Um recorte por mídia e enquadramento. Só publicar arquivos completos."""
    pasta.mkdir(parents=True, exist_ok=True)
    stat = origem.stat()
    key = [1, origem.resolve().as_posix(), stat.st_size, stat.st_mtime_ns,
           float(inicio), float(dur), float(x), float(y), LARGURA, ALTURA, FFMPEG]
    digest = hashlib.sha256(json.dumps(key, default=str).encode()).hexdigest()[:32]
    alvo = pasta / f"vertical_{digest}.mp4"
    selo = alvo.with_suffix(".json")

    def assinatura():
        st = alvo.stat()
        return [st.st_size, st.st_mtime_ns]

    try:
        if json.loads(selo.read_text(encoding="ascii")) == assinatura() and alvo.stat().st_size:
            print("[Short] REUSO da fonte vertical")
            return alvo
    except (OSError, ValueError):
        pass
    tmp = pasta / f"{uuid.uuid4().hex}.mp4"
    try:
        _recorta(origem, tmp, inicio, dur, x, y)
        atual = origem.stat()
        if (stat.st_size, stat.st_mtime_ns) != (atual.st_size, atual.st_mtime_ns):
            raise RuntimeError("A fonte mudou durante o recorte")
        os.replace(tmp, alvo)
        selo.write_text(json.dumps(assinatura()), encoding="ascii")
    finally:
        tmp.unlink(missing_ok=True)
    return alvo


def montar(config: Path, inicio: float, fim: float, saida: str,
           face_x: float = 50, face_y: float = 35,
           gancho: str = "", topo: str = "", cor: str = "#FF6B00",
           crf: int = 18, ajustes=None, projeto=None, sequencia=None, preparar=False) -> Path | dict:
    # absoluto desde o inicio: `config.parent` alimenta o relative_to(PUBLIC)
    # mais abaixo, e caminho relativo na entrada quebrava ali, longe daqui.
    config = Path(config).resolve()
    cfg = projeto if projeto is not None else json.loads(config.read_text(encoding="utf-8"))
    if sequencia is not None:
        validar_render(sequencia, PUBLIC)
        return exportar(sequencia, config.parent / "shorts", saida)
    novo = derivar(cfg, inicio, fim, {**(ajustes or {}), "verticalDraft": True})
    validar_render(novo, PUBLIC)
    dur = novo["videoDuration"]
    origem = PUBLIC / cfg["videoSrc"]
    if preparar:
        if not origem.resolve().is_relative_to(config.parent.resolve()):
            raise ValueError("A fonte precisa pertencer ao projeto")
        if cfg.get("multicam") or any(v.get("src") not in (None, "", cfg["videoSrc"]) for v in novo["videoClips"]):
            raise ValueError("Consolide a montagem multicâmera antes de preparar a sequência")
    destino = config.parent / "shorts"
    destino.mkdir(parents=True, exist_ok=True)


    print(f"[Short] recortando {inicio:.2f}s..{fim:.2f}s ({dur:.1f}s) "
          f"com foco em {face_x:.0f}%,{face_y:.0f}%")
    clipe = fonte_vertical(origem, destino, inicio, dur, face_x, face_y)

    novo["videoSrc"] = clipe.relative_to(PUBLIC).as_posix()

    if preparar:
        novo["videoBaseDurationSec"] = dur
        for v in novo["videoClips"]:
            v.update(src=novo["videoSrc"], srcStart=v["startSec"], baseDurationSec=dur)
        return novo

    # O gancho e o texto que segura os 2 primeiros segundos — e onde o short
    # ganha ou perde quem esta rolando o feed.
    if gancho:
        novo["titles"].insert(0, {"id": "short-gancho", "startSec": 0.0,
                                  "endSec": min(2.5, dur), "style": "hero",
                                  "text": gancho})
    if topo:
        novo["titles"].append({"id": "short-topo", "startSec": 0.0,
                               "endSec": dur, "style": "lower3rd", "text": topo})
    if cor:
        novo["barColor"] = cor

    return exportar(novo, destino, saida)


def exportar(novo, destino, saida):
    destino.mkdir(parents=True, exist_ok=True)
    cfg_out = destino / f"{Path(saida).stem}_config.json"
    cfg_out.write_text(json.dumps(novo, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[Short] {len(novo.get('captions', []))} legendas, {len(novo.get('titles', []))} titulos, "
          f"{len(novo.get('sfx', []))} sfx, {len(novo.get('brolls', []))} b-rolls no trecho")

    r = subprocess.run([sys.executable, "forge_render.py",
                        "--config", str(cfg_out), "--out", saida,
                        "--encoder", "auto"], cwd=RAIZ)
    if r.returncode != 0:
        raise RuntimeError(f"forge_render saiu {r.returncode}")

    return cfg_out


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Recorta um short 9:16 de um projeto.")
    ap.add_argument("config")
    ap.add_argument("--inicio", type=float, required=True)
    ap.add_argument("--fim", type=float, required=True)
    ap.add_argument("--saida")
    ap.add_argument("--preparar", action="store_true")
    ap.add_argument("--face-x", type=float, default=50)
    ap.add_argument("--face-y", type=float, default=35)
    ap.add_argument("--gancho", default="")
    ap.add_argument("--topo", default="")
    ap.add_argument("--cor", default="")
    ap.add_argument("--crf", type=int, default=18)
    ap.add_argument("--snapshot", action="store_true")
    a = ap.parse_args()
    dados = json.loads(sys.stdin.buffer.read()) if a.snapshot else {}
    if not a.preparar and not a.saida:
        ap.error("Indique --saida ou --preparar")
    result = montar(Path(a.config), a.inicio, a.fim, a.saida,
           a.face_x, a.face_y, a.gancho, a.topo, a.cor, a.crf, dados.get("ajustes"), dados.get("projeto"), dados.get("sequencia"), a.preparar)
    if a.preparar:
        print(json.dumps(result))
