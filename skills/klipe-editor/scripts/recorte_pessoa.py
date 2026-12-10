#!/usr/bin/env python3
"""Recorte da pessoa (mascara) de um projeto Klipe, pela ferramenta do proprio
Klipe: tools/assistant_vision.py com o MediaPipe Selfie Multiclass, o mesmo do
painel "Remover fundo". Nao poe camada na timeline: o recorte fica registrado
em `efeitoMascaras` no edit_config.json e quem le e o motor (itens `efeito`).

    listar   recortes registrados e trechos de efeito que ainda estao sem
    gerar    recorta o que falta (ou --trecho A B) e registra
    retocar  corrige uma area da mascara entre dois segundos
             (--tirar: apareceu fundo; --por: sumiu um pedaco da pessoa)
    voltar   desfaz o ultimo gerar/retocar do recorte que cobre --em SEGUNDO

Nada e apagado: o recorte refeito ou retocado vira um arquivo novo e o antigo
fica anotado em `antes`, pra voltar atras.

Escreve no edit_config.json. Com o editor aberto, recarregue a pagina depois
(salvar pelo editor regravaria o estado antigo por cima).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

LIMITE_TRECHO = 30.0      # o tools/assistant_vision.py recusa trecho maior


# ── projeto ────────────────────────────────────────────────────────────
def raizes(config_path: Path) -> tuple[Path, Path, str]:
    proj = config_path.resolve().parent
    if proj.parent.name != "projects" or proj.parent.parent.name != "public":
        raise SystemExit("Passe public/projects/<slug>/edit_config.json de um Klipe.")
    publico = proj.parent.parent
    return publico.parent, publico, proj.name


def ler_config(p: Path) -> tuple[dict, int]:
    texto = p.read_text(encoding="utf-8")
    recuo = 2
    for linha in texto.splitlines()[1:3]:
        if linha.strip():
            recuo = len(linha) - len(linha.lstrip(" ")) or 2
            break
    return json.loads(texto), recuo


def gravar_config(p: Path, cfg: dict, recuo: int) -> None:
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(cfg, ensure_ascii=False, indent=recuo) + "\n", encoding="utf-8")
    os.replace(tmp, p)


def python_visao(raiz: Path, escolhido: str | None) -> str:
    cands = [escolhido, os.environ.get("KLIPE_VISION_PYTHON")]
    venv = raiz / ".venv-vision" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    cands += [str(venv) if venv.exists() else None, sys.executable]
    for c in cands:
        if not c:
            continue
        ok = subprocess.run([c, "-c", "import mediapipe, cv2"], capture_output=True).returncode == 0
        if ok:
            return c
    raise SystemExit("Nenhum Python com mediapipe e cv2. Passe --python <python.exe> (o mesmo de "
                     "KLIPE_VISION_PYTHON do servidor) ou instale com tools/setup_assistant_vision.py.")


def sondar(ffprobe: str, arq: Path) -> tuple[int, int, float]:
    out = subprocess.run([ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height,r_frame_rate", "-of", "json", str(arq)],
                         capture_output=True, text=True, check=True).stdout
    st = json.loads(out)["streams"][0]
    n, d = st["r_frame_rate"].split("/")
    return int(st["width"]), int(st["height"]), float(n) / float(d)


# ── trechos ────────────────────────────────────────────────────────────
def juntar(trechos, dur):
    out = []
    for a, b in sorted((max(0.0, a), min(dur, b)) for a, b in trechos):
        if b <= a:
            continue
        if out and a <= out[-1][1] + 0.05:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    partes = []
    for a, b in out:                    # pedacos de ate 30 s
        while b - a > LIMITE_TRECHO:
            partes.append((a, a + LIMITE_TRECHO))
            a += LIMITE_TRECHO
        partes.append((a, b))
    return [(round(a, 3), round(b, 3)) for a, b in partes]


def cmd_listar(cfg, publico, ef):
    regs = cfg.get("efeitoMascaras") or []
    fontes = ef.recortes(cfg, publico)
    if fontes and fontes[0]["modo"] == "cinza":
        print(f"mascara do projeto: {fontes[0]['src']} (vale para o video inteiro)")
    print(f"recortes registrados (efeitoMascaras): {len(regs)}")
    for m in regs:
        print(f"  {m.get('startSec')}..{m.get('endSec')}  {m.get('src')}")
    faltam = 0
    for t in cfg.get("titles") or []:
        for a, b in ef.falta_recorte(t, cfg, publico):
            faltam += 1
            print(f"FALTA  {t.get('id')} ({(t.get('opcoes') or {}).get('tipo')}): {a}..{b}")
    if not faltam:
        print("nenhum item efeito sem recorte")


def cmd_gerar(args, cfg, raiz, publico, slug, ef, ffmpeg):
    dur = float(cfg.get("videoDuration") or 0)
    if args.trecho:
        brutos = [(args.trecho[0], args.trecho[1])]
    else:
        brutos = []
        for t in cfg.get("titles") or []:
            for a, b in ef.falta_recorte(t, cfg, publico):
                # margem: a vertigem monta o fundo limpo com ate 2,5 s em volta
                brutos.append((a - args.margem, b + args.margem))
    trechos = juntar(brutos, dur)
    if not trechos:
        print("Nada a recortar: todo item efeito que precisa da pessoa ja tem recorte.")
        return False
    py = python_visao(raiz, args.python)
    fonte = publico / cfg["videoSrc"]
    modelo = raiz / "models" / "selfie_multiclass.tflite"
    lista = list(cfg.get("efeitoMascaras") or [])
    novos = []
    for a, b in trechos:
        rel = f"projects/{slug}/assistant/person-{uuid.uuid4()}.mp4"
        saida = publico / rel
        saida.parent.mkdir(parents=True, exist_ok=True)
        pedido = {"source": str(fonte), "output": str(saida), "config": cfg, "startSec": a, "endSec": b,
                  "ffmpeg": ffmpeg, "model": str(modelo), "strength": args.limpeza,
                  "feather": args.suavidade, "islands": not args.sem_ilhas, "backgroundOutput": None}
        print(f"recortando {a}..{b} s ...", flush=True)
        r = subprocess.run([py, str(raiz / "tools" / "assistant_vision.py"), "person"],
                           input=json.dumps(pedido), capture_output=True, text=True, cwd=raiz)
        if r.returncode:
            raise SystemExit(f"falhou em {a}..{b}: {r.stderr.strip()[-800:]}")
        res = json.loads(r.stdout)
        fim = round(a + float(res["duration"]), 6)
        novos.append({"src": rel, "startSec": a, "endSec": fim,
                      "limpeza": args.limpeza, "suavidade": args.suavidade})
        print(f"  ok: {res['frames']} quadros -> {rel}")
    # o recorte novo vale mais: entra no comeco; o que ele cobre inteiro sai da
    # lista (o arquivo fica, anotado em `antes` do novo, pra voltar atras)
    for n in novos:
        cobertos = [m for m in lista if float(m["startSec"]) >= n["startSec"] - 1e-3
                    and float(m["endSec"]) <= n["endSec"] + 1e-3]
        if cobertos:
            n["antes"] = [m["src"] for m in cobertos]
        lista = [m for m in lista if m not in cobertos]
    cfg["efeitoMascaras"] = novos + lista
    return True


def cmd_retocar(args, cfg, publico, slug, ffmpeg, ffprobe):
    if not args.tirar and not args.por:
        raise SystemExit("Diga o que corrigir: --tirar X,Y,RAIO (apareceu fundo) ou --por X,Y,RAIO.")
    lista = list(cfg.get("efeitoMascaras") or [])
    alvo = [m for m in lista if float(m["endSec"]) > args.de and float(m["startSec"]) < args.ate]
    if not alvo:
        raise SystemExit(f"Nenhum recorte registrado entre {args.de} e {args.ate} s. Rode `gerar` antes.")
    import numpy as np
    W, H = int(cfg.get("width") or 1080), int(cfg.get("height") or 1920)

    def circulos(txt, valor):
        out = []
        for c in txt or []:
            x, y, r = (float(v) for v in c.split(","))
            out.append((x, y, r, valor))
        return out
    marcas = circulos(args.tirar, 0.0) + circulos(args.por, 255.0)
    for m in alvo:
        src = publico / m["src"]
        w2, h, fps = sondar(ffprobe, src)
        w = w2 // 2
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        rel = f"projects/{slug}/assistant/person-{uuid.uuid4()}.mp4"
        dst = publico / rel
        le = subprocess.Popen([ffmpeg, "-v", "error", "-i", str(src), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                              stdout=subprocess.PIPE)
        gr = subprocess.Popen([ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                               "-s", f"{w2}x{h}", "-r", f"{fps:.6f}", "-i", "-", "-an", "-c:v", "libx264",
                               "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p",
                               "-movflags", "+faststart", str(dst)], stdin=subprocess.PIPE)
        k = mexidos = 0
        tam = w2 * h * 3
        while True:
            b = le.stdout.read(tam)
            if len(b) < tam:
                break
            q = np.frombuffer(b, np.uint8).reshape(h, w2, 3).copy()
            t = float(m["startSec"]) + k / fps
            if args.de - 1e-3 <= t <= args.ate + 1e-3:
                alfa = q[:, w:, 0].astype(np.float32)
                for x, y, r, valor in marcas:
                    cx, cy, rr = x * w / W, y * h / H, max(1.0, r * w / W)
                    s = max(1.0, args.suave * w / W)
                    d = np.hypot(xx - cx, yy - cy)
                    peso = np.clip((rr + s - d) / (2 * s), 0, 1)
                    alfa = alfa * (1 - peso) + valor * peso
                q[:, w:, :] = alfa.clip(0, 255).astype(np.uint8)[..., None]
                mexidos += 1
            gr.stdin.write(q.tobytes())
            k += 1
        gr.stdin.close()
        le.stdout.close()
        if gr.wait() or le.wait():
            raise SystemExit(f"ffmpeg falhou retocando {m['src']}")
        print(f"retocado {m['src']}: {mexidos} de {k} quadros -> {rel}")
        m["antes"] = [m["src"]] + list(m.get("antes") or [])
        m["src"] = rel
    cfg["efeitoMascaras"] = lista
    return True


def cmd_voltar(args, cfg, publico):
    lista = list(cfg.get("efeitoMascaras") or [])
    alvo = [m for m in lista if float(m["startSec"]) <= args.em < float(m["endSec"])]
    if not alvo:
        raise SystemExit(f"Nenhum recorte registrado cobre {args.em} s.")
    m = alvo[0]
    antes = list(m.get("antes") or [])
    if not antes:
        raise SystemExit(f"{m['src']} nao tem versao anterior anotada.")
    if not (publico / antes[0]).is_file():
        raise SystemExit(f"a versao anterior sumiu do disco: {antes[0]}")
    feito = m["src"]
    m["src"], m["antes"] = antes[0], antes[1:]
    if not m["antes"]:
        del m["antes"]
    print(f"voltou para {m['src']} (o arquivo {feito} continua no disco)")
    cfg["efeitoMascaras"] = lista
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("acao", choices=["listar", "gerar", "retocar", "voltar"])
    ap.add_argument("config", type=Path, help="public/projects/<slug>/edit_config.json")
    ap.add_argument("--trecho", type=float, nargs=2, metavar=("DE", "ATE"),
                    help="gerar: recorta este intervalo (s) em vez do que falta nos efeitos")
    ap.add_argument("--margem", type=float, default=2.5, help="gerar: segundos a mais em volta de cada item")
    ap.add_argument("--limpeza", type=float, default=50, help="0-100, como no painel Remover fundo")
    ap.add_argument("--suavidade", type=float, default=0.6, help="0-4, borda do recorte")
    ap.add_argument("--sem-ilhas", action="store_true", help="nao apagar pedacos soltos de fundo")
    ap.add_argument("--python", help="Python com mediapipe (padrao: KLIPE_VISION_PYTHON)")
    ap.add_argument("--de", type=float, help="retocar: segundo inicial")
    ap.add_argument("--ate", type=float, help="retocar: segundo final")
    ap.add_argument("--tirar", action="append", metavar="X,Y,RAIO",
                    help="retocar: apaga a mascara nesse circulo (coordenadas do video, ex. 1080x1920)")
    ap.add_argument("--por", action="append", metavar="X,Y,RAIO", help="retocar: marca como pessoa")
    ap.add_argument("--suave", type=float, default=12, help="retocar: borda do circulo, em px")
    ap.add_argument("--em", type=float, help="voltar: um segundo coberto pelo recorte")
    args = ap.parse_args()

    raiz, publico, slug = raizes(args.config)
    sys.path.insert(0, str(raiz))
    from motioncore import efeito_fonte as ef
    from motioncore.ffbin import ffmpeg as _ff, ffprobe as _fp
    cfg, recuo = ler_config(args.config)
    if args.acao == "listar":
        cmd_listar(cfg, publico, ef)
        return 0
    if args.acao == "gerar":
        mudou = cmd_gerar(args, cfg, raiz, publico, slug, ef, _ff())
    elif args.acao == "voltar":
        if args.em is None:
            raise SystemExit("voltar precisa de --em SEGUNDO.")
        mudou = cmd_voltar(args, cfg, publico)
    else:
        if args.de is None or args.ate is None or args.ate <= args.de:
            raise SystemExit("retocar precisa de --de e --ate (segundos da timeline).")
        mudou = cmd_retocar(args, cfg, publico, slug, _ff(), _fp())
    if mudou:
        gravar_config(args.config, cfg, recuo)
        print(f"gravado {args.config} - recarregue o editor (/p/{slug}) antes de mexer nele")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
