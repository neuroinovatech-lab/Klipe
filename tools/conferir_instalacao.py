#!/usr/bin/env python3
"""Confere, em poucos minutos, se ESTE Klipe edita e exporta nesta maquina.

Monta um projeto de teste com um video sintetico (4 s, vertical, com som), dois
itens `efeito` (um que le a pessoa e um que nao le), faz o recorte da pessoa e
roda os outros modelos do MediaPipe (maos, corpo, rosto, objetos e sons), se
estiver instalado, valida o projeto, desenha um quadro e
exporta pelo mesmo render do botao "Render Video". No fim apaga o projeto de
teste (o MP4 fica na pasta temporaria, para conferir).

    .venv/bin/python tools/conferir_instalacao.py        (Mac)
    .venv\\Scripts\\python.exe tools\\conferir_instalacao.py (Windows)

A ultima linha e KLIPE_CONFERENCIA_OK ou KLIPE_CONFERENCIA_FALHA: <etapa>.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
PUBLICO = RAIZ / "public"
SLUG = "_conferencia-instalacao"
DUR = 4.0


def etapa(nome: str) -> None:
    print(f"\n== {nome}", flush=True)


def falhou(onde: str, detalhe: str = "") -> int:
    if detalhe:
        print(detalhe.strip()[-3000:])
    print(f"KLIPE_CONFERENCIA_FALHA: {onde}")
    return 1


def rodar(cmd: list[str], timeout: float) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=RAIZ, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout)


def python_visao() -> str | None:
    cands = [os.environ.get("KLIPE_VISION_PYTHON"),
             str(RAIZ / ".venv-vision" / ("Scripts/python.exe" if os.name == "nt" else "bin/python"))]
    for c in cands:
        if c and Path(c).exists():
            return c
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manter", action="store_true", help="nao apaga o projeto de teste no fim")
    args = ap.parse_args()

    sys.path.insert(0, str(RAIZ))
    from motioncore.ffbin import ffmpeg, ffprobe

    proj = PUBLICO / "projects" / SLUG
    saida_dir = Path(tempfile.gettempdir()) / "klipe-conferencia"
    saida_dir.mkdir(parents=True, exist_ok=True)
    render = saida_dir / "conferencia.mp4"
    render.unlink(missing_ok=True)
    shutil.rmtree(proj, ignore_errors=True)
    proj.mkdir(parents=True)
    t0 = time.time()
    try:
        etapa("1/7 video de teste (ffmpeg)")
        video = proj / "video.mp4"
        r = rodar([ffmpeg(), "-v", "error", "-y",
                   "-f", "lavfi", "-i", f"testsrc2=size=1080x1920:rate=30:duration={DUR}",
                   "-f", "lavfi", "-i", f"sine=frequency=440:sample_rate=48000:duration={DUR}",
                   "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(video)], 120)
        if r.returncode or not video.exists():
            return falhou("ffmpeg nao gerou o video de teste", r.stderr)
        print(f"ok: {ffmpeg()}")

        etapa("2/7 projeto com dois efeitos")
        src = f"projects/{SLUG}/video.mp4"
        cfg = {
            "projectName": SLUG, "videoDuration": DUR, "fps": 30, "videoSrc": src,
            "width": 1080, "height": 1920, "aspectRatio": "9:16", "keepRanges": [],
            "videoClips": [{"id": "v", "startSec": 0, "endSec": DUR, "src": src}],
            "titles": [
                {"id": "fx-a", "startSec": 0.5, "endSec": 2.0, "text": "antes e depois", "style": "efeito",
                 "opcoes": {"tipo": "antes_depois", "textos": {"antes": "antes", "depois": "depois"}}},
                {"id": "fx-b", "startSec": 2.0, "endSec": 3.6, "text": "profundidade", "style": "efeito",
                 "opcoes": {"tipo": "profundidade", "textos": {"atras": "KLIPE", "frente": "conferido"}}},
            ],
            "brolls": [], "zooms": [], "shortsClips": [], "shapes": [], "sfx": [], "musicTracks": [],
            "captions": [], "showCaptions": False, "audioRegions": [],
        }
        conf = proj / "edit_config.json"
        conf.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("ok")

        etapa("3/7 recorte da pessoa (MediaPipe)")
        py_v = python_visao()
        if py_v:
            r = rodar([sys.executable, "skills/klipe-editor/scripts/recorte_pessoa.py", "gerar", str(conf),
                       "--python", py_v], 600)
            if r.returncode:
                return falhou("recorte da pessoa", r.stdout + r.stderr)
            print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "ok")
        else:
            print("pulado: recorte nao instalado (.venv-vision); o efeito que le a pessoa desenha sem ela")

        etapa("4/7 maos, corpo, rosto, objetos e sons (MediaPipe)")
        if py_v:
            r = rodar([sys.executable, "skills/klipe-editor/scripts/rastreio.py", "gerar", str(conf),
                       "--python", py_v], 900)
            if r.returncode or "AVISO: a analise de som falhou" in r.stdout:
                return falhou("rastreio do MediaPipe", r.stdout + r.stderr)
            indice = json.loads((proj / "assistant" / "rastreios.json").read_text(encoding="utf-8"))
            if not indice.get("rastreios") or not indice.get("sons"):
                return falhou("rastreio do MediaPipe", "o indice saiu sem rastreio ou sem sons")
            ver = saida_dir / "pontos.jpg"
            r = rodar([sys.executable, "skills/klipe-editor/scripts/rastreio.py", "ver", str(conf), "--em", "1.0",
                       "--saida", str(ver)], 120)
            if r.returncode or not ver.exists():
                return falhou("quadro com os pontos", r.stdout + r.stderr)
            print(f"ok: 6 modelos rodaram; quadro com os pontos em {ver}")
        else:
            print("pulado: MediaPipe nao instalado (.venv-vision)")

        etapa("5/7 validar o projeto")
        r = rodar([sys.executable, "skills/klipe-editor/scripts/validate_project.py", str(conf)], 120)
        print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "")
        if r.returncode:
            return falhou("validacao do projeto", r.stdout + r.stderr)

        etapa("6/7 desenhar um quadro com o efeito")
        quadro = saida_dir / "quadro.jpg"
        r = rodar([sys.executable, "skills/klipe-editor/scripts/quadro_efeito.py", str(conf), "1.2", "2.8",
                   "--saida", str(quadro)], 300)
        if r.returncode or not quadro.exists():
            return falhou("quadro do efeito", r.stdout + r.stderr)
        print(f"ok: {quadro}")

        etapa("7/7 exportar (o mesmo render do botao Render Video)")
        r = rodar([sys.executable, "forge_render.py", "--config", str(conf), "--out", str(render),
                   "--encoder", "auto"], 900)
        if r.returncode or not render.exists():
            return falhou("render", r.stdout + r.stderr)
        p = rodar([ffprobe(), "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height",
                   "-of", "json", str(render)], 60)
        info = json.loads(p.stdout or "{}")
        dur = float((info.get("format") or {}).get("duration") or 0)
        tipos = sorted(s.get("codec_type") for s in info.get("streams") or [])
        vid = next((s for s in info.get("streams") or [] if s.get("codec_type") == "video"), {})
        print(f"ok: {render} ({dur:.2f} s, {vid.get('width')}x{vid.get('height')}, {'+'.join(tipos)})")
        if abs(dur - DUR) > 0.25 or (vid.get("width"), vid.get("height")) != (1080, 1920) or "audio" not in tipos:
            return falhou("o video exportado saiu diferente do esperado", p.stdout)
    except subprocess.TimeoutExpired as e:
        return falhou(f"demorou demais ({' '.join(map(str, e.cmd[:3]))})")
    finally:
        if not args.manter:
            shutil.rmtree(proj, ignore_errors=True)
    print(f"\nKLIPE_CONFERENCIA_OK em {time.time() - t0:.0f} s (render de teste: {render})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
