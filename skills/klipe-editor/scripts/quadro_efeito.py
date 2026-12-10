#!/usr/bin/env python3
"""Mostra, sem abrir o editor, como fica um instante da timeline com os itens
`efeito`: o quadro pronto (efeito sobre o video, desenhado pelo mesmo motor do
preview e do render) e, com --recorte, o recorte da pessoa que o motor esta
usando, sobre magenta (todo magenta que aparece DENTRO da pessoa e pedaco que
faltou; todo fundo que aparece FORA dela, em vez de magenta, e fundo que sobrou).

Com --grade desenha linhas a cada 120 px com as coordenadas do video (1080x1920
num vertical): sao essas coordenadas que o `recorte_pessoa.py retocar` recebe.

    python quadro_efeito.py public/projects/<slug>/edit_config.json 2.1 5.9 --recorte --grade
    -> <pasta temporaria>/klipe-quadros/<slug>.jpg (ou --saida); o caminho sai impresso
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("config", type=Path)
    ap.add_argument("segundos", type=float, nargs="+", help="instantes da timeline")
    ap.add_argument("--recorte", action="store_true", help="mostra tambem a mascara da pessoa")
    ap.add_argument("--grade", action="store_true", help="linhas de coordenada a cada 120 px")
    ap.add_argument("--item", help="usa este item efeito (id) mesmo fora do instante")
    ap.add_argument("--largura", type=int, default=540, help="largura de cada painel")
    ap.add_argument("--saida", type=Path)
    args = ap.parse_args()

    cfg_path = args.config.resolve()
    publico = cfg_path.parent.parent.parent
    raiz = publico.parent
    sys.path.insert(0, str(raiz))
    import skia
    from motioncore.efeito_fonte import injetar, recortes
    from motioncore.efeitos.fonte import ler_tudo
    from motioncore.render import registry
    from motioncore.scene import Title, TitleRenderer

    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    W, H = int(cfg.get("width") or 1080), int(cfg.get("height") or 1920)
    w = args.largura - args.largura % 2
    h = int(round(w * H / W / 2)) * 2
    fps = float(cfg.get("fps") or 30)
    video = publico / cfg["videoSrc"]
    efeitos = [t for t in cfg.get("titles") or [] if t.get("style") == "efeito"]
    rends: dict = {}
    paineis = []

    def grade(im):
        if not args.grade:
            return
        d = ImageDraw.Draw(im)
        k = w / W
        for x in range(0, W + 1, 120):
            d.line([(x * k, 0), (x * k, h)], fill=(0, 255, 255), width=1)
            d.text((x * k + 2, 14), str(x), fill=(0, 255, 255))
        for y in range(0, H + 1, 120):
            d.line([(0, y * k), (w, y * k)], fill=(0, 255, 255), width=1)
            d.text((2, y * k + 2), str(y), fill=(0, 255, 255))

    for T in args.segundos:
        base = ler_tudo(video, w, h, ss=T, t=0.05)
        if not len(base):
            raise SystemExit(f"nao li quadro do video em {T} s")
        base = base[0].astype(np.float32)
        if args.item:
            item = next((t for t in efeitos if t.get("id") == args.item), None)
            if item is None:
                raise SystemExit(f"item efeito {args.item!r} nao existe")
        else:
            item = next((t for t in efeitos if t["startSec"] <= T < t["endSec"]), None)
        rotulo = f"{T:.2f}s"
        im = base
        if item is not None:
            tid = item.get("id")
            if tid not in rends:
                ti = injetar(item, cfg, publico)
                dur = float(ti["endSec"]) - float(ti["startSec"])
                rends[tid] = TitleRenderer(Title.from_dict(dict(ti, startSec=0.0, endSec=dur)), w, h, fps=fps,
                                           registry=registry())
            # para baixo, como o render e o player: um item que comeca entre
            # dois quadros (1.15 s a 30 fps) mostra o quadro anterior
            f = max(0, int(math.floor((T - float(item["startSec"])) * fps + 1e-6)))
            surf = skia.Surface(w, h)
            with surf as c:
                c.clear(skia.Color4f(0, 0, 0, 0))
                rends[tid].draw_frame(c, f)
            a = np.asarray(surf.makeImageSnapshot().toarray())
            rgba = a[..., [2, 1, 0, 3]] if surf.imageInfo().colorType() == skia.kBGRA_8888_ColorType else a
            al = rgba[..., 3:4].astype(np.float32) / 255
            im = rgba[..., :3].astype(np.float32) + base * (1 - al)
            rotulo += f"  {tid} ({(item.get('opcoes') or {}).get('tipo')})"
        pi = Image.fromarray(im.clip(0, 255).astype(np.uint8))
        grade(pi)
        ImageDraw.Draw(pi).text((6, 2), rotulo, fill=(255, 40, 40))
        paineis.append(pi)
        if args.recorte:
            rs = [r for r in recortes(cfg, publico, T - 0.05, T + 0.05)
                  if r["desde"] - 1e-6 <= T and (r["ate"] is None or T < float(r["ate"]))]
            if rs:
                r = rs[0]
                m = ler_tudo(publico / r["src"], w, h, fmt="gray", ss=T - float(r["desde"]), t=0.05,
                             modo=r["modo"])
                m = (m[0].astype(np.float32) / 255)[..., None] if len(m) else np.zeros((h, w, 1), np.float32)
                mag = np.array([255, 0, 255], np.float32)
                pm = Image.fromarray((base * m + mag * (1 - m)).clip(0, 255).astype(np.uint8))
                txt = f"recorte {Path(r['src']).name[:22]}"
            else:
                pm = Image.new("RGB", (w, h), (40, 40, 40))
                txt = "sem recorte neste instante"
            grade(pm)
            ImageDraw.Draw(pm).text((6, 2), txt, fill=(255, 255, 255))
            paineis.append(pm)

    folha = Image.new("RGB", (w * len(paineis), h))
    for i, p in enumerate(paineis):
        folha.paste(p, (w * i, 0))
    saida = args.saida or (Path(tempfile.gettempdir()) / "klipe-quadros" / f"{cfg_path.parent.name}.jpg")
    saida.parent.mkdir(parents=True, exist_ok=True)
    folha.save(saida, quality=88)
    print(saida)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
