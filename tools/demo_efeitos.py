#!/usr/bin/env python3
"""Monta um projeto de demonstracao com os 16 efeitos de video em sequencia, a
partir de um video seu com uma pessoa aparecendo (de preferencia falando para a
camera, vertical, com pelo menos 20 s).

Serve para conferir se os efeitos saem nesta maquina iguais aos das outras: o
mesmo video, com as mesmas opcoes, da o mesmo resultado em qualquer uma. Os
textos de cada efeito sao os padroes do catalogo (motioncore/efeitos), os
mesmos que o painel do editor poe quando voce adiciona o efeito.

    .venv/bin/python tools/demo_efeitos.py --video ~/Movies/eu-falando.mp4          (Mac)
    .venv\\Scripts\\python.exe tools\\demo_efeitos.py --video C:\\videos\\eu.mp4      (Windows)

Faz, em ordem: corta 19,75 s do video (de --inicio em diante) em 1080x1920,
cria public/projects/<slug>/, recorta a pessoa com o MediaPipe, valida o
projeto, desenha uma folha com um quadro de cada efeito e, com --renderizar,
exporta pelo mesmo render do botao "Render Video".

A ultima linha e KLIPE_DEMO_EFEITOS_OK <slug> ou KLIPE_DEMO_EFEITOS_FALHA: <etapa>.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
PUBLICO = RAIZ / "public"
DUR = 19.75
# (inicio, fim) de cada efeito, na ordem do catalogo (01 a 16)
TEMPOS = [(0, 1.15), (1.15, 1.65), (1.65, 2.6), (2.6, 3.4), (3.4, 4.5), (4.5, 5.6), (5.6, 6.7), (6.7, 7.8),
          (7.8, 8.75), (8.75, 9.75), (9.75, 10.7), (10.7, 11.7), (11.7, 12.75), (12.75, 13.6), (13.6, 16.6),
          (16.6, 19.75)]
MIN_DUR = 8.0


def etapa(nome: str) -> None:
    print(f"\n== {nome}", flush=True)


def falhou(onde: str, detalhe: str = "") -> int:
    if detalhe:
        print(detalhe.strip()[-3000:])
    print(f"KLIPE_DEMO_EFEITOS_FALHA: {onde}")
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


def sondar(ffprobe: str, video: Path) -> tuple[float, bool]:
    r = rodar([ffprobe, "-v", "error", "-show_entries", "format=duration:stream=codec_type",
               "-of", "json", str(video)], 60)
    info = json.loads(r.stdout or "{}")
    dur = float((info.get("format") or {}).get("duration") or 0)
    tem_som = any(s.get("codec_type") == "audio" for s in info.get("streams") or [])
    return dur, tem_som


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", type=Path, required=True, help="video com uma pessoa aparecendo")
    ap.add_argument("--inicio", type=float, default=0.0, help="segundo do video onde a demonstracao comeca")
    ap.add_argument("--fundo", type=Path, help="video para o fundo da tela verde e a tela do celular (opcional)")
    ap.add_argument("--slug", default="demo-efeitos", help="nome do projeto (padrao: demo-efeitos)")
    ap.add_argument("--substituir", action="store_true", help="apaga e refaz o projeto se ele ja existir")
    ap.add_argument("--renderizar", action="store_true", help="exporta o MP4 no fim")
    args = ap.parse_args()

    sys.path.insert(0, str(RAIZ))
    from motioncore.efeitos import TIPOS
    from motioncore.efeitos import comum
    from motioncore.ffbin import ffmpeg, ffprobe

    t0 = time.time()
    origem = args.video.expanduser().resolve()
    if not origem.is_file():
        return falhou("video nao encontrado", str(origem))
    fundo_src = None
    if args.fundo:
        fundo_src = args.fundo.expanduser().resolve()
        if not fundo_src.is_file():
            return falhou("video de fundo nao encontrado", str(fundo_src))
    slug = args.slug.strip()
    if not slug or "/" in slug or "\\" in slug or slug.startswith("."):
        return falhou("slug invalido", slug)
    if len(TIPOS) != len(TEMPOS):
        return falhou("catalogo de efeitos mudou", f"{len(TIPOS)} tipos para {len(TEMPOS)} tempos")

    # fontes que os efeitos usam e nao vem no repositorio (public/fonts fica
    # fora do git): sem elas a letra sai na fonte padrao do sistema
    fontes = [comum.GX, comum.GB, comum.GS, comum.MM, comum.MSB, comum.PF, comum.PFI, comum.BEB, comum.GOB,
              comum.COR]
    faltam = [f for f in fontes if not (comum.FONTES / f).is_file()]
    if faltam:
        print("KLIPE_AVISO: FONTES_FALTANDO " + ", ".join(faltam))
        print(f"(sem elas o texto dos efeitos sai na fonte padrao; os arquivos vao em {comum.FONTES})")

    proj = PUBLICO / "projects" / slug
    if proj.exists():
        if not args.substituir:
            return falhou("projeto ja existe", f"{proj} ja existe; use --substituir para refazer ou --slug outro")
        shutil.rmtree(proj)
    proj.mkdir(parents=True)
    conf = proj / "edit_config.json"

    try:
        etapa("1/5 cortar o video (1080x1920)")
        dur_origem, tem_som = sondar(ffprobe(), origem)
        dur = round(min(DUR, dur_origem - args.inicio), 3)
        if dur < MIN_DUR:
            return falhou("video curto demais",
                          f"sobram {max(0.0, dur):.1f} s a partir de {args.inicio} s; precisa de {MIN_DUR:.0f} s ou mais")
        k = dur / DUR
        video = proj / "video.mp4"
        cmd = [ffmpeg(), "-v", "error", "-y", "-ss", f"{args.inicio:.3f}", "-i", str(origem)]
        if not tem_som:
            cmd += ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
        cmd += ["-t", f"{dur:.3f}", "-map", "0:v:0", "-map", "0:a:0" if tem_som else "1:a:0",
                "-vf", "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(video)]
        r = rodar(cmd, 600)
        if r.returncode or not video.exists():
            return falhou("ffmpeg nao cortou o video", r.stderr)
        dur = round(sondar(ffprobe(), video)[0] or dur, 3)
        print(f"ok: {dur:.2f} s" + ("" if k == 1 else f" (video curto: tempos dos efeitos x{k:.2f})"))

        src = f"projects/{slug}/video.mp4"
        fundo = ""
        if fundo_src:
            (proj / "broll").mkdir()
            destino = proj / "broll" / f"fundo{fundo_src.suffix.lower()}"
            shutil.copy2(fundo_src, destino)
            fundo = f"projects/{slug}/broll/{destino.name}"

        etapa("2/5 projeto com os 16 efeitos")
        itens = []
        for (a, b), t in zip(TEMPOS, sorted(TIPOS.values(), key=lambda t: t.num)):
            textos = dict(t.campos)
            if fundo and "fundo" in textos:
                textos["fundo"] = fundo
            if fundo and "tela" in textos:
                textos["tela"] = fundo
            itens.append({"id": f"fx-{t.num}-{t.id}", "startSec": round(a * k, 3), "endSec": round(b * k, 3),
                          "text": f"{t.num} {t.nome}", "style": "efeito",
                          "opcoes": {"tipo": t.id, "textos": textos}})
        itens[-1]["endSec"] = dur
        cfg = {
            "projectName": slug, "videoDuration": dur, "fps": 30, "videoSrc": src,
            "width": 1080, "height": 1920, "aspectRatio": "9:16", "keepRanges": [],
            "videoClips": [{"id": "v", "startSec": 0, "endSec": dur, "src": src}],
            "titles": itens,
            "brolls": [], "zooms": [], "shortsClips": [], "shapes": [], "sfx": [], "musicTracks": [],
            "captions": [], "showCaptions": False, "audioRegions": [],
        }
        conf.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"ok: {conf.relative_to(RAIZ)}")

        etapa("3/5 recorte da pessoa (MediaPipe)")
        py_v = python_visao()
        sem_recorte = py_v is None
        if py_v:
            r = rodar([sys.executable, "skills/klipe-editor/scripts/recorte_pessoa.py", "gerar", str(conf),
                       "--python", py_v], 1800)
            if r.returncode:
                return falhou("recorte da pessoa", r.stdout + r.stderr)
            print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "ok")
        else:
            print("KLIPE_AVISO: SEM_RECORTE (MediaPipe nao instalado: os efeitos que leem a pessoa "
                  "saem sem ela na frente)")

        etapa("4/5 validar e desenhar um quadro de cada efeito")
        r = rodar([sys.executable, "skills/klipe-editor/scripts/validate_project.py", str(conf)], 120)
        print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "")
        if r.returncode:
            return falhou("validacao do projeto", r.stdout + r.stderr)
        instantes = [round(it["startSec"] + 0.6 * (it["endSec"] - it["startSec"]), 3) for it in itens]
        tira = proj / "conferencia" / "tira.jpg"
        tira.parent.mkdir(exist_ok=True)
        r = rodar([sys.executable, "skills/klipe-editor/scripts/quadro_efeito.py", str(conf),
                   *map(str, instantes), "--largura", "270", "--saida", str(tira)], 1800)
        if r.returncode or not tira.exists():
            return falhou("quadros dos efeitos", r.stdout + r.stderr)
        from PIL import Image
        im = Image.open(tira)
        w, h = im.width // len(instantes), im.height
        folha = Image.new("RGB", (w * 4, h * 4))
        for i in range(len(instantes)):
            folha.paste(im.crop((w * i, 0, w * (i + 1), h)), (w * (i % 4), h * (i // 4)))
        folha_path = proj / "conferencia" / "folha-efeitos.jpg"
        folha.save(folha_path, quality=90)
        tira.unlink()
        print(f"ok: {folha_path}")

        etapa("5/5 exportar (o mesmo render do botao Render Video)")
        render = proj / "renders" / f"{slug}.mp4"
        if args.renderizar:
            render.parent.mkdir(exist_ok=True)
            r = rodar([sys.executable, "forge_render.py", "--config", str(conf), "--out", str(render),
                       "--encoder", "auto"], 3600)
            if r.returncode or not render.exists():
                return falhou("render", r.stdout + r.stderr)
            dur_r = sondar(ffprobe(), render)[0]
            if abs(dur_r - dur) > 0.25:
                return falhou("o video exportado saiu com outra duracao", f"{dur_r:.2f} s em vez de {dur:.2f} s")
            print(f"ok: {render} ({dur_r:.2f} s)")
        else:
            print("pulado (use --renderizar)")
    except subprocess.TimeoutExpired as e:
        return falhou(f"demorou demais ({' '.join(map(str, e.cmd[:3]))})")

    print(f"\nprojeto: /p/{slug}  ({time.time() - t0:.0f} s)")
    print(f"folha: {folha_path}")
    if args.renderizar:
        print(f"video: {render}")
    if faltam:
        print("KLIPE_AVISO: FONTES_FALTANDO " + ", ".join(faltam))
    print(f"KLIPE_DEMO_EFEITOS_OK {slug}" + ("  (sem recorte da pessoa)" if sem_recorte else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
