#!/usr/bin/env python3
"""MediaPipe no Klipe: maos, gestos, corpo, rosto, objetos e sons de um projeto.

    gerar            analisa o video (todo, ou --trecho A B) e guarda o rastreio
    listar           rastreios guardados e o que cada um tem
    pontos           onde esta cada coisa num segundo (--em S), em pixels da tela
    ver              imagem do quadro como aparece na tela, com os pontos desenhados
    seguir           faz um b-roll que ja existe seguir um ponto (keyframes)
    objeto           poe uma imagem (PNG) na tela seguindo um ponto
    recortar-objeto  recorta, de um quadro, o objeto apontado (vira PNG)
    eventos          gestos, expressoes, objetos e sons no tempo

Pontos: `grupo.parte`, lados do corpo da PESSOA (num video sem espelho a mao
direita dela aparece na esquerda da tela; selfie espelhada: --espelhado):
    mao_direita.palma, mao.indicador_ponta, corpo.ombro_esquerdo, corpo.pe_direito,
    rosto.olho_esquerdo, rosto.boca, rosto.centro, objeto.copo ...
`pontos` lista o que existe no rastreio. Tudo em segundos da timeline.

Os arquivos ficam em public/projects/<slug>/assistant/ e o indice em
assistant/rastreios.json (fora do edit_config.json). `seguir` e `objeto`
escrevem no edit_config.json: com o editor aberto, recarregue a pagina
depois (salvar pelo editor regravaria o estado antigo por cima).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recorte_pessoa import gravar_config, ler_config, python_visao, raizes  # noqa: E402

LIMITE = 60.0       # segundos por analise (o tools/assistant_vision.py aceita ate 120)
TAREFAS = ("maos", "corpo", "rosto", "objetos")


# ── indice de rastreios do projeto ─────────────────────────────────────────
def indice_arq(publico: Path, slug: str) -> Path:
    return publico / "projects" / slug / "assistant" / "rastreios.json"


def ler_indice(publico, slug) -> dict:
    try:
        d = json.loads(indice_arq(publico, slug).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        d = {}
    d.setdefault("rastreios", [])
    d.setdefault("sons", [])
    return d


def gravar_indice(publico, slug, d):
    arq = indice_arq(publico, slug)
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, arq)


def assinatura_video(publico, cfg) -> dict:
    p = publico / cfg["videoSrc"]
    return {"src": cfg["videoSrc"], "bytes": p.stat().st_size if p.exists() else None}


class Rastreios:
    """Os rastreios do projeto que valem para o video atual, o mais novo primeiro."""

    def __init__(self, publico, slug, cfg, R):
        self.cfg = cfg
        idx = ler_indice(publico, slug)
        vid = assinatura_video(publico, cfg)
        self.velhos = [r for r in idx["rastreios"] if r.get("video") != vid]
        self.lista = []
        for r in idx["rastreios"]:
            if r.get("video") != vid:
                continue
            arq = publico / r["src"]
            if arq.exists():
                self.lista.append(R.Rastreio.abrir(arq))
        self.sons = [publico / s["src"] for s in idx["sons"] if s.get("video") == vid and (publico / s["src"]).exists()]

    def em(self, t: float, grupo: str | None = None):
        for r in self.lista:
            if r.ini - 1e-3 <= t <= r.fim + 1e-3 and (grupo is None or r.d.get(grupo)):
                return r
        return None

    def ponto(self, nome, t, espelhado=False):
        r = self.em(t, _grupo_dados(nome))
        return r.ponto(nome, t, espelhado) if r else None

    def tamanho(self, nome, t, espelhado=False):
        r = self.em(t, _grupo_dados(nome))
        return r.tamanho(nome, t, espelhado) if r else None

    def falta(self, a, b, grupo):
        """Trechos de [a, b] sem rastreio com esse grupo."""
        buracos, t = [], a
        while t < b - 1e-3:
            r = self.em(t, grupo)
            if r:
                t = r.fim
                continue
            ini = t
            while t < b - 1e-3 and not self.em(t, grupo):
                t += 0.1
            buracos.append((round(ini, 2), round(min(t, b), 2)))
        return buracos


def _grupo_dados(nome):
    g = nome.split(".", 1)[0]
    return {"mao": "maos", "corpo": "corpo", "rosto": "rosto", "objeto": "objetos"}[g.split("_")[0].rstrip("2")]


def exigir(rs: Rastreios, a, b, nome, config):
    falta = rs.falta(a, b, _grupo_dados(nome))
    if falta:
        trechos = ", ".join(f"{x}-{y} s" for x, y in falta)
        raise SystemExit(f"Sem rastreio de {_grupo_dados(nome)} em {trechos}. Rode antes:\n"
                         f"  python skills/klipe-editor/scripts/rastreio.py gerar {config} "
                         f"--trecho {falta[0][0]} {falta[-1][1]}")


# ── gerar ──────────────────────────────────────────────────────────────────
def pedacos(a, b):
    out = []
    while b - a > LIMITE:
        out.append((round(a, 3), round(a + LIMITE, 3)))
        a += LIMITE
    out.append((round(a, 3), round(b, 3)))
    return out


def rodar_visao(py, raiz, modo, pedido):
    r = subprocess.run([py, str(raiz / "tools" / "assistant_vision.py"), modo], input=json.dumps(pedido),
                       capture_output=True, text=True, cwd=raiz)
    if r.returncode:
        linhas = [l for l in r.stderr.splitlines() if l.strip() and not l.startswith(("INFO:", "WARNING:", "W0000",
                                                                                       "I0000", "E0000"))]
        motivo = linhas[-1] if linhas else f"o processo caiu (codigo {r.returncode})"
        raise SystemExit(f"a analise falhou ({modo}): {motivo[-800:]}")
    return json.loads(r.stdout.strip().splitlines()[-1])


def modelos(raiz):
    sys.path.insert(0, str(raiz / "tools"))
    import mediapipe_modelos as mm
    faltam = [c for c in mm.CATALOGO if not mm.presente(c, raiz)]
    if faltam:
        mm.baixar(faltam, raiz)
    return {c: str(mm.caminho(c, raiz)) for c in mm.CATALOGO}


def cmd_gerar(a, cfg, raiz, publico, slug, ffmpeg):
    dur = float(cfg.get("videoDuration") or 0)
    ini, fim = (max(0.0, a.trecho[0]), min(dur, a.trecho[1])) if a.trecho else (0.0, dur)
    if fim <= ini:
        raise SystemExit("trecho vazio.")
    tarefas = [t.strip() for t in a.tarefas.split(",") if t.strip()]
    desconhecidas = [t for t in tarefas if t not in TAREFAS + ("sons",)]
    if desconhecidas:
        raise SystemExit(f"tarefa desconhecida: {', '.join(desconhecidas)} (use {', '.join(TAREFAS)}, sons)")
    py = python_visao(raiz, a.python)
    mods = modelos(raiz)
    fonte = publico / cfg["videoSrc"]
    conf = {k: cfg.get(k) for k in ("width", "height", "fps")}
    idx = ler_indice(publico, slug)
    vid = assinatura_video(publico, cfg)
    visuais = [t for t in tarefas if t != "sons"]
    novos = []
    if visuais:
        for x, y in pedacos(ini, fim):
            rel = f"projects/{slug}/assistant/rastreio-{uuid.uuid4().hex[:12]}.json"
            (publico / rel).parent.mkdir(parents=True, exist_ok=True)
            print(f"analisando {x}..{y} s ({', '.join(visuais)}) ...", flush=True)
            res = rodar_visao(py, raiz, "track", {
                "source": str(fonte), "output": str(publico / rel), "config": conf, "startSec": x, "endSec": y,
                "ffmpeg": ffmpeg, "models": mods, "tasks": visuais, "hands": a.maos, "faces": a.rostos,
                "people": a.pessoas, "objectsFps": a.objetos_fps})
            novos.append({"src": rel, "startSec": x, "endSec": round(x + res["duration"], 4),
                          "tarefas": visuais, "fps": conf["fps"], "video": vid})
            print(f"  ok: {res['quadros']} quadros -> {rel}")
        # o novo cobre o velho inteiro e tem as mesmas tarefas (ou mais): o velho sai
        manter = []
        for r in idx["rastreios"]:
            coberto = any(n["startSec"] <= r["startSec"] + 1e-3 and r["endSec"] <= n["endSec"] + 1e-3
                          and set(r.get("tarefas", [])) <= set(n["tarefas"]) for n in novos)
            if coberto or r.get("video") != vid:
                (publico / r["src"]).unlink(missing_ok=True)
            else:
                manter.append(r)
        idx["rastreios"] = novos + manter
        gravar_indice(publico, slug, idx)
    if "sons" in tarefas:
        rel = f"projects/{slug}/assistant/sons-{uuid.uuid4().hex[:12]}.json"
        print(f"ouvindo {ini}..{fim} s ...", flush=True)
        try:
            res = rodar_visao(py, raiz, "sounds", {"source": str(fonte), "output": str(publico / rel),
                                                     "startSec": ini, "endSec": fim, "ffmpeg": ffmpeg,
                                                     "models": mods})
        except SystemExit as erro:
            # o som e a parte menos importante: o rastreio da imagem ja esta salvo
            print(f"  AVISO: a analise de som falhou, o resto ficou salvo. {erro}")
            res = None
        if res is not None:
            for s in idx["sons"]:
                if (s["startSec"] >= ini - 1e-3 and s["endSec"] <= fim + 1e-3) or s.get("video") != vid:
                    (publico / s["src"]).unlink(missing_ok=True)
            idx["sons"] = [{"src": rel, "startSec": ini, "endSec": fim, "video": vid}] + [
                s for s in idx["sons"] if (publico / s["src"]).exists()]
            gravar_indice(publico, slug, idx)
            print(f"  ok: {res['janelas']} janelas de som -> {rel}")
    fps_video = sondar_fps(raiz, fonte)
    if fps_video and abs(fps_video - float(cfg.get("fps", 30))) > 0.01:
        print(f"AVISO: o video tem {fps_video:.3f} fps e o projeto {cfg.get('fps')}: os pontos seguem o "
              f"fps do projeto, como o render.")


def sondar_fps(raiz, fonte):
    sys.path.insert(0, str(raiz))
    from motioncore.ffbin import ffprobe
    try:
        out = subprocess.run([ffprobe(), "-v", "error", "-select_streams", "v:0", "-show_entries",
                              "stream=r_frame_rate", "-of", "csv=p=0", str(fonte)],
                             capture_output=True, text=True, check=True).stdout.strip()
        n, d = out.split("/")
        return float(n) / float(d)
    except Exception:
        return None


def cmd_listar(rs: Rastreios):
    if not rs.lista and not rs.sons:
        print("Nenhum rastreio para o video atual. Rode: rastreio.py gerar <config>")
    for r in rs.lista:
        vistos = {k: sum(1 for f in r.d[k] if f) for k in TAREFAS if r.d.get(k)}
        print(f"{r.ini:7.2f}-{r.fim:7.2f} s  {r.n} quadros  " +
              "  ".join(f"{k}: visto em {v}" for k, v in vistos.items()) + f"  ({Path(r.origem).name})")
        print("   pontos: " + "; ".join(r.nomes()))
    for s in rs.sons:
        d = json.loads(s.read_text(encoding="utf-8"))
        print(f"{d['startSec']:7.2f}-{d['endSec']:7.2f} s  sons: {len(d['janelas'])} janelas ({s.name})")
    if rs.velhos:
        print(f"({len(rs.velhos)} rastreio(s) de uma versao anterior do video foram ignorados: rode gerar de novo)")


# ── pontos e imagem ────────────────────────────────────────────────────────
RESUMO = {
    "mao": ("pulso", "palma", "polegar_ponta", "indicador_ponta", "medio_ponta"),
    "corpo": ("nariz", "ombro_direito", "ombro_esquerdo", "cotovelo_direito", "cotovelo_esquerdo",
              "pulso_direito", "pulso_esquerdo", "quadril", "joelho_direito", "joelho_esquerdo",
              "pe_direito", "pe_esquerdo"),
    "rosto": ("centro", "olho_direito", "olho_esquerdo", "nariz", "boca", "testa", "queixo"),
}


def cmd_pontos(a, rs, R, cfg):
    t = a.em
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    achou = False

    def linha(nome, r):
        p = r.ponto(nome, t, a.espelhado)
        if not p:
            return f"    {nome:34} (nao visto)"
        x, y = R.tela(cfg, t, *p)
        fora = "" if 0 <= x <= W and 0 <= y <= H else "  [fora da tela]"
        return f"    {nome:34} x={x:7.1f}  y={y:7.1f}{fora}"

    for grupo in ("maos", "corpo", "rosto"):
        r = rs.em(t, grupo)
        if not r:
            continue
        i = int(round(r.quadro(t)))
        if grupo == "maos":
            for lado in ("direita", "esquerda"):
                if not r._no_quadro(f"mao_{lado}", "pulso", i):
                    continue
                achou = True
                g = r.gesto(lado, i)
                gtxt = f"  gesto: {R.GESTOS.get(g[0], g[0])} ({g[1]:.2f})" if g else ""
                print(f"mao_{lado}{gtxt}")
                partes = R.MAO if a.todos else RESUMO["mao"]
                for parte in partes:
                    print(linha(f"mao_{lado}.{parte}", r))
        elif grupo == "corpo" and r._no_quadro("corpo", "peito", i):
            achou = True
            print("corpo")
            for parte in (R.CORPO if a.todos else RESUMO["corpo"]):
                print(linha(f"corpo.{parte}", r))
        elif grupo == "rosto":
            rostos = r.d["rosto"][i] if 0 <= i < r.n else []
            for k, rr in enumerate(rostos or []):
                achou = True
                g = "rosto" if k == 0 else "rosto2"
                expr = sorted(rr.get("e", {}).items(), key=lambda kv: -kv[1])[:5]
                print(f"{g}  expressoes: " + ", ".join(f"{n} {v:.2f}" for n, v in expr))
                for parte in (["centro", *R.ROSTO] if a.todos else RESUMO["rosto"]):
                    print(linha(f"{g}.{parte}", r))
    r = rs.em(t, "objetos")
    if r:
        i = int(round(r.quadro(t)))
        objs = r.d["objetos"]
        j = next((j for j in sorted(range(len(objs)), key=lambda j: abs(j - i)) if objs[j] is not None), None)
        for o in (objs[j] if j is not None else []):
            achou = True
            c = o["c"]
            x0, y0 = R.tela(cfg, t, c[0], c[1])
            x1, y1 = R.tela(cfg, t, c[0] + c[2], c[1] + c[3])
            nome = R.OBJETOS_PT.get(o["r"].replace(" ", "_"), o["r"])
            print(f"objeto.{nome:27} caixa x={x0:.0f}..{x1:.0f}  y={y0:.0f}..{y1:.0f}  (certeza {o['s']:.2f})")
    if not achou:
        print(f"Nada rastreado em {t} s (sem rastreio aqui, ou nada visivel). Veja: rastreio.py listar")


LIGA_MAO = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (5, 9), (9, 10), (10, 11), (11, 12),
            (9, 13), (13, 14), (14, 15), (15, 16), (13, 17), (17, 18), (18, 19), (19, 20), (0, 17)]
LIGA_CORPO = [(11, 12), (11, 13), (13, 15), (12, 14), (14, 16), (11, 23), (12, 24), (23, 24), (23, 25),
              (25, 27), (24, 26), (26, 28), (27, 31), (28, 32), (27, 29), (28, 30), (15, 19), (16, 20)]


def quadro_tela(raiz, publico, cfg, t):
    """O quadro do video principal como aparece na tela em t (zoom e
    transformacao do clipe aplicados; sem titulos nem b-roll)."""
    from PIL import Image
    sys.path.insert(0, str(raiz))
    from motioncore import rastreio as R
    from motioncore.ffbin import ffmpeg
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    png = subprocess.run([ffmpeg(), "-v", "error", "-ss", f"{max(0.0, t):.4f}", "-i", str(publico / cfg["videoSrc"]),
                          "-vf", f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}",
                          "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
                         capture_output=True, check=True).stdout
    import io
    img = Image.open(io.BytesIO(png)).convert("RGB")
    Hm = R.homografia(cfg, t)
    inv = R.inverter(Hm)
    k = inv[2][2]
    coef = [v / k for v in (inv[0][0], inv[0][1], inv[0][2], inv[1][0], inv[1][1], inv[1][2], inv[2][0], inv[2][1])]
    return img.transform((W, H), Image.PERSPECTIVE, coef, Image.BILINEAR, fillcolor=(0, 0, 0))


def cmd_ver(a, rs, R, raiz, publico, slug, cfg):
    from PIL import ImageDraw
    t = a.em
    img = quadro_tela(raiz, publico, cfg, t)
    dr = ImageDraw.Draw(img)
    W = img.width
    esp = max(2, W // 270)

    def P(r, i, grupo, k=None, parte=None):
        if parte:
            p = r._no_quadro(grupo, parte, i)
        else:
            p = k
        return R.tela(cfg, t, *p[:2]) if p else None

    r = rs.em(t, "maos")
    if r:
        i = int(round(r.quadro(t)))
        for lado, cor in (("direita", (255, 80, 80)), ("esquerda", (80, 160, 255))):
            m = r.maos[lado][i] if 0 <= i < r.n else None
            if not m:
                continue
            pts = [R.tela(cfg, t, p[0], p[1]) for p in m["p"]]
            for u, v in LIGA_MAO:
                dr.line([pts[u], pts[v]], fill=cor, width=esp)
            for x, y in pts:
                dr.ellipse([x - esp * 1.5, y - esp * 1.5, x + esp * 1.5, y + esp * 1.5], fill=(255, 255, 255))
            g = r.gesto(lado, i)
            x, y = pts[0]
            dr.text((x + 10, y + 10), f"mao_{lado}" + (f" {R.GESTOS.get(g[0], g[0])}" if g else ""), fill=cor)
    r = rs.em(t, "corpo")
    if r:
        i = int(round(r.quadro(t)))
        pessoas = r.d["corpo"][i] if 0 <= i < r.n else []
        for pts in pessoas or []:
            tp = [R.tela(cfg, t, p[0], p[1]) if p[3] >= 0.3 else None for p in pts]
            for u, v in LIGA_CORPO:
                if tp[u] and tp[v]:
                    dr.line([tp[u], tp[v]], fill=(255, 210, 60), width=esp)
    r = rs.em(t, "rosto")
    if r:
        i = int(round(r.quadro(t)))
        for rr in (r.d["rosto"][i] if 0 <= i < r.n else []) or []:
            for p in rr["p"]:
                x, y = R.tela(cfg, t, p[0], p[1])
                dr.ellipse([x - esp, y - esp, x + esp, y + esp], fill=(60, 255, 160))
    r = rs.em(t, "objetos")
    if r:
        i = int(round(r.quadro(t)))
        objs = r.d["objetos"]
        j = next((j for j in sorted(range(len(objs)), key=lambda j: abs(j - i)) if objs[j] is not None), None)
        for o in (objs[j] if j is not None else []):
            c = o["c"]
            x0, y0 = R.tela(cfg, t, c[0], c[1])
            x1, y1 = R.tela(cfg, t, c[0] + c[2], c[1] + c[3])
            dr.rectangle([x0, y0, x1, y1], outline=(200, 100, 255), width=esp)
            dr.text((x0 + 6, y0 + 6), f"{R.OBJETOS_PT.get(o['r'].replace(' ', '_'), o['r'])} {o['s']:.2f}",
                    fill=(200, 100, 255))
    if a.largura and a.largura < img.width:
        img = img.resize((a.largura, round(img.height * a.largura / img.width)))
    saida = Path(a.saida) if a.saida else Path(tempfile.gettempdir()) / "klipe-quadros" / f"{slug}-pontos-{t:.2f}.jpg"
    saida.parent.mkdir(parents=True, exist_ok=True)
    img.save(saida, quality=88)
    print(saida)


# ── seguir ─────────────────────────────────────────────────────────────────
def caminho_ponto(rs, R, cfg, nome, a, b, espelhado, suave, lacuna, escala_com):
    """Amostras por quadro da saida entre a e b: tempos, posicoes na tela,
    fator de tamanho (ou None) e buracos longos."""
    fps = float(cfg.get("fps", 30))
    j0, j1 = int(math.ceil(a * fps - 1e-6)), int(math.floor(b * fps + 1e-6))
    ts = [j / fps for j in range(j0, j1 + 1)]
    if len(ts) < 2:
        raise SystemExit("trecho curto demais para seguir.")
    brutos = []
    for t in ts:
        p = rs.ponto(nome, t, espelhado)
        brutos.append(R.tela(cfg, t, *p) if p else None)
    pos, longos = R.preencher(brutos, int(round(lacuna * fps)))
    if pos is None:
        raise SystemExit(f"'{nome}' nao aparece entre {a} e {b} s. Veja: rastreio.py pontos <config> --em {a}")
    pos = R.suavizar(pos, suave * 0.12 * fps)
    fator = None
    if escala_com:
        tams = [rs.tamanho(nome, t, espelhado) for t in ts]
        validos = sorted(v for v in tams if v)
        if validos:
            ref = validos[len(validos) // 2]
            tams, _ = R.preencher([(v / ref,) if v else None for v in tams], int(round(lacuna * fps)))
            fator = [v[0] for v in R.suavizar(tams, max(suave, 0.5) * 0.25 * fps)]
    buracos = [(round(ts[i0], 2), round(ts[i1], 2)) for i0, i1 in longos]
    return ts, pos, fator, buracos


def aplicar_seguir(item, ts, pos, fator, cfg, R, deslocar, tol):
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    ini = float(item["startSec"])
    rel = [t - ini for t in ts]
    kf = dict(item.get("keyframes") or {})
    kf["posX"] = R.keyframes(rel, [p[0] - W / 2 + deslocar[0] for p in pos], tol)
    kf["posY"] = R.keyframes(rel, [p[1] - H / 2 + deslocar[1] for p in pos], tol)
    base = float(item.get("scale", 1) or 1)
    if fator:
        kf["scale"] = R.keyframes(rel, [max(0.02, base * f) for f in fator], 0.004, casas=4)
    item["keyframes"] = kf
    return len(kf["posX"]) + len(kf["posY"]) + len(kf.get("scale") or [])


def parse_xy(txt):
    try:
        x, y = (float(v) for v in txt.split(","))
        return x, y
    except ValueError:
        raise SystemExit(f"use X,Y (ex.: 0,-40), recebi '{txt}'")


def cmd_seguir(a, rs, R, cfg):
    item = next((b for b in cfg.get("brolls") or [] if b.get("id") == a.item), None)
    if not item:
        ids = ", ".join(str(b.get("id")) for b in cfg.get("brolls") or []) or "nenhum"
        raise SystemExit(f"b-roll '{a.item}' nao existe. b-rolls: {ids}")
    ini, fim = float(item["startSec"]), float(item["endSec"])
    de = ini if a.de is None else max(ini, a.de)
    ate = fim if a.ate is None else min(fim, a.ate)
    exigir(rs, de, ate, a.ponto, a.config)
    ts, pos, fator, buracos = caminho_ponto(rs, R, cfg, a.ponto, de, ate, a.espelhado, a.suave, a.lacuna,
                                            a.escala_com)
    n = aplicar_seguir(item, ts, pos, fator, cfg, R, parse_xy(a.deslocar), a.tolerancia)
    print(f"b-roll {a.item} segue {a.ponto} de {de} a {ate} s: {n} keyframes")
    for x, y in buracos:
        print(f"  {a.ponto} some entre {x} e {y} s: ali o item fica parado na ultima posicao vista")
    return True


# ── objeto: imagem que segue um ponto ──────────────────────────────────────
def camada_objeto(raiz, publico, slug, cfg, imagem: Path, altura, largura, dur):
    """MP4 cor|alpha do tamanho do quadro, com a imagem no centro: o formato
    de b-roll com transparencia que o player e o render ja usam."""
    from PIL import Image
    sys.path.insert(0, str(raiz))
    from motioncore.ffbin import ffmpeg
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    fps = float(cfg.get("fps", 30))
    obj = Image.open(imagem).convert("RGBA")
    if largura:
        esc = largura / obj.width
    else:
        esc = (altura or round(H * 0.16)) / obj.height
    obj = obj.resize((max(2, round(obj.width * esc)), max(2, round(obj.height * esc))), Image.LANCZOS)
    tela = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    tela.alpha_composite(obj, ((W - obj.width) // 2, (H - obj.height) // 2))
    lado = Image.new("RGB", (2 * W, H))
    cor = Image.new("RGB", (W, H))
    cor.paste(tela.convert("RGB"), (0, 0))
    lado.paste(cor, (0, 0))
    lado.paste(tela.getchannel("A").convert("RGB"), (W, 0))
    rel = f"projects/{slug}/broll/objeto-{uuid.uuid4().hex[:10]}.mp4"
    saida = publico / rel
    saida.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "lado.png"
        lado.save(png)
        subprocess.run([ffmpeg(), "-v", "error", "-y", "-loop", "1", "-framerate", f"{fps}", "-i", str(png),
                        "-t", f"{dur:.4f}", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
                        "-tune", "stillimage", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(saida)],
                       check=True)
    return rel, (obj.width, obj.height)


def cmd_objeto(a, rs, R, raiz, publico, slug, cfg):
    imagem = Path(a.imagem)
    if not imagem.is_file():
        cand = publico / a.imagem
        imagem = cand if cand.is_file() else imagem
    if not imagem.is_file():
        raise SystemExit(f"imagem nao encontrada: {a.imagem}")
    if a.de is None or a.ate is None or a.ate <= a.de:
        raise SystemExit("objeto precisa de --de e --ate (segundos da timeline).")
    exigir(rs, a.de, a.ate, a.ponto, a.config)
    dur = a.ate - a.de
    rel, tam = camada_objeto(raiz, publico, slug, cfg, imagem, a.altura, a.largura, dur)
    item = {"id": f"objeto-{uuid.uuid4().hex[:8]}", "src": rel, "label": a.rotulo or f"Objeto em {a.ponto}",
            "startSec": round(a.de, 4), "endSec": round(a.ate, 4), "baseDurationSec": round(dur, 4),
            "alpha": True}
    if a.surge:
        item["fadeIn"] = item["fadeOut"] = round(min(a.surge, dur / 3), 3)
    ts, pos, fator, buracos = caminho_ponto(rs, R, cfg, a.ponto, a.de, a.ate, a.espelhado, a.suave, a.lacuna,
                                            a.escala_com)
    n = aplicar_seguir(item, ts, pos, fator, cfg, R, parse_xy(a.deslocar), a.tolerancia)
    cfg.setdefault("brolls", []).append(item)
    print(f"b-roll {item['id']} ({tam[0]}x{tam[1]} px) segue {a.ponto} de {a.de} a {a.ate} s: {n} keyframes -> {rel}")
    for x, y in buracos:
        print(f"  {a.ponto} some entre {x} e {y} s: ali o objeto fica parado na ultima posicao vista")
    return True


# ── recortar objeto ────────────────────────────────────────────────────────
def cmd_recortar(a, rs, R, raiz, publico, slug, cfg, ffmpeg):
    t = a.em
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    if a.objeto:
        p = rs.ponto(f"objeto.{a.objeto}", t)
        if not p:
            raise SystemExit(f"objeto '{a.objeto}' nao visto em {t} s (veja: rastreio.py pontos --em {t})")
        xn, yn = p
    elif a.ponto:
        p = rs.ponto(a.ponto, t, a.espelhado)
        if not p:
            raise SystemExit(f"'{a.ponto}' nao visto em {t} s")
        xn, yn = p
    elif a.x is not None and a.y is not None:
        inv = R.inverter(R.homografia(cfg, t))
        x, y = R.aplicar(inv, a.x, a.y)
        xn, yn = x / W, y / H
    else:
        raise SystemExit("diga onde: --x X --y Y (pixels da tela), --objeto copo ou --ponto mao_direita.palma")
    rel = f"projects/{slug}/assistant/objeto-{uuid.uuid4().hex[:10]}.png"
    py = python_visao(raiz, a.python)
    res = rodar_visao(py, raiz, "object", {
        "source": str(publico / cfg["videoSrc"]), "output": str(publico / rel), "ffmpeg": ffmpeg,
        "config": {k: cfg.get(k) for k in ("width", "height", "fps")}, "atSec": t, "x": xn, "y": yn,
        "radius": a.raio, "models": modelos(raiz)})
    print(f"recorte: {rel} ({res['tamanho'][0]}x{res['tamanho'][1]} px). Use com: rastreio.py objeto "
          f"{a.config} --imagem public/{rel} --ponto ... --de ... --ate ...")


# ── eventos ────────────────────────────────────────────────────────────────
def trechos(vals, fps, minimo, ponte=2):
    """[(i0, i1, rotulo)] de sequencias com o mesmo rotulo (None = nada)."""
    out = []
    cur = None
    for i, v in enumerate(vals + [None]):
        if cur and (v == cur[2] or (v is None and i - cur[1] <= ponte and i < len(vals))):
            if v == cur[2]:
                cur[1] = i
            continue
        if cur and (cur[1] - cur[0] + 1) / fps >= minimo:
            out.append(tuple(cur))
        cur = [i, i, v] if v is not None else None
    return out


EXPRESSOES = {
    "sorriso": lambda e: (e.get("mouthSmileLeft", 0) + e.get("mouthSmileRight", 0)) / 2 >= 0.5,
    "boca aberta": lambda e: e.get("jawOpen", 0) >= 0.35,
    "piscada": lambda e: min(e.get("eyeBlinkLeft", 0), e.get("eyeBlinkRight", 0)) >= 0.5,
    "sobrancelhas levantadas": lambda e: e.get("browInnerUp", 0) >= 0.5,
    "bochecha cheia": lambda e: e.get("cheekPuff", 0) >= 0.4,
    "biquinho": lambda e: e.get("mouthPucker", 0) >= 0.6,
}


def cmd_eventos(a, rs, R):
    tipos = [t.strip() for t in a.tipos.split(",")]
    eventos = []
    for r in rs.lista:
        fps = r.fps
        tempo = lambda i: round(r.ini + i / fps, 2)
        if "gestos" in tipos and r.maos:
            for lado in ("direita", "esquerda"):
                vals = []
                for i in range(r.n):
                    g = r.gesto(lado, i)
                    vals.append(g[0] if g and g[1] >= 0.55 else None)
                for i0, i1, g in trechos(vals, fps, a.minimo):
                    eventos.append((tempo(i0), tempo(i1 + 1), "gesto", f"{R.GESTOS.get(g, g)} (mao {lado})"))
        if "maos" in tipos and r.maos:
            for lado in ("direita", "esquerda"):
                vals = ["visivel" if r.maos[lado][i] else None for i in range(r.n)]
                for i0, i1, _ in trechos(vals, fps, max(a.minimo, 0.3), ponte=6):
                    eventos.append((tempo(i0), tempo(i1 + 1), "mao", f"mao {lado} na tela"))
        if "expressoes" in tipos and r.d.get("rosto"):
            for nome, teste in EXPRESSOES.items():
                vals = [nome if (f and teste(f[0].get("e", {}))) else None for f in r.d["rosto"][: r.n]]
                minimo = 0.05 if nome == "piscada" else a.minimo
                for i0, i1, _ in trechos(vals, fps, minimo, ponte=1):
                    eventos.append((tempo(i0), tempo(i1 + 1), "expressao", nome))
        if "objetos" in tipos and r.d.get("objetos"):
            vistos = {}
            for i, f in enumerate(r.d["objetos"][: r.n]):
                for o in f or []:
                    if o["s"] >= 0.5:
                        vistos.setdefault(o["r"], set()).add(i)
            passo = max(1, round(fps / 6))
            for rot, quadros in vistos.items():
                if rot == "person":
                    continue
                vals = [rot if i in quadros else None for i in range(r.n)]
                for i0, i1, _ in trechos(vals, fps, a.minimo, ponte=passo * 3):
                    eventos.append((tempo(i0), tempo(i1 + passo), "objeto",
                                    R.OBJETOS_PT.get(rot.replace(" ", "_"), rot)))
    if "sons" in tipos:
        ignorar = {"Speech", "Silence", "Inside, small room", "Inside, large room or hall", "Narration, monologue",
                   "Male speech, man speaking", "Female speech, woman speaking", "Conversation"}
        for arq in rs.sons:
            d = json.loads(arq.read_text(encoding="utf-8"))
            cur = None
            for w in d["janelas"] + [None]:
                top = None
                if w:
                    for nome, s in w["c"]:
                        if nome not in ignorar and s >= 0.3:
                            top = nome
                            break
                if cur and top == cur[2]:
                    cur[1] = w["t"] + d["janela"]
                    continue
                if cur:
                    eventos.append((round(cur[0], 2), round(cur[1], 2), "som", cur[2]))
                cur = [w["t"], w["t"] + d["janela"], top] if top else None
    eventos.sort()
    if a.json:
        print(json.dumps([{"de": e[0], "ate": e[1], "tipo": e[2], "o_que": e[3]} for e in eventos],
                         ensure_ascii=False, indent=1))
    else:
        for e in eventos:
            print(f"{e[0]:7.2f}-{e[1]:7.2f} s  {e[2]:9}  {e[3]}")
        if not eventos:
            print("Nenhum evento. Gestos e expressoes precisam de `gerar`; sons de `gerar --tarefas sons`.")


# ── main ───────────────────────────────────────────────────────────────────
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("acao", choices=["gerar", "listar", "pontos", "ver", "seguir", "objeto", "recortar-objeto",
                                     "eventos"])
    ap.add_argument("config", type=Path, help="public/projects/<slug>/edit_config.json")
    g = ap.add_argument_group("gerar")
    g.add_argument("--trecho", type=float, nargs=2, metavar=("DE", "ATE"), help="padrao: o video inteiro")
    g.add_argument("--tarefas", default="maos,corpo,rosto,objetos,sons",
                   help="maos,corpo,rosto,objetos,sons (padrao: todas)")
    g.add_argument("--maos", type=int, default=2, help="quantas maos procurar")
    g.add_argument("--rostos", type=int, default=2)
    g.add_argument("--pessoas", type=int, default=1, help="quantos corpos procurar")
    g.add_argument("--objetos-fps", type=float, default=6, help="analises de objeto por segundo")
    g.add_argument("--python", help="Python com mediapipe (padrao: .venv-vision ou KLIPE_VISION_PYTHON)")
    g = ap.add_argument_group("pontos, ver, recortar-objeto")
    g.add_argument("--em", type=float, help="segundo da timeline")
    g.add_argument("--todos", action="store_true", help="pontos: todas as partes, nao so o resumo")
    g.add_argument("--saida", help="ver: arquivo .jpg")
    g.add_argument("--largura", type=int, default=540, help="ver: largura da imagem / objeto: largura do objeto")
    g.add_argument("--x", type=float, help="recortar-objeto: x na tela (px)")
    g.add_argument("--y", type=float, help="recortar-objeto: y na tela (px)")
    g.add_argument("--objeto", help="recortar-objeto: tipo do objeto detectado (copo, celular...)")
    g.add_argument("--raio", type=float, help="recortar-objeto: so olha este raio (px) em volta do ponto; "
                                              "para objeto pequeno, que sem isso vira a pessoa inteira")
    g = ap.add_argument_group("seguir, objeto")
    g.add_argument("--item", help="seguir: id do b-roll")
    g.add_argument("--ponto", help="grupo.parte, ex. mao_direita.palma")
    g.add_argument("--de", type=float)
    g.add_argument("--ate", type=float)
    g.add_argument("--deslocar", default="0,0", help="DX,DY em px da tela (ex.: 0,-60 = 60 px acima)")
    g.add_argument("--suave", type=float, default=0.5, help="0 = cru, 1 = bem suave (tira tremida)")
    g.add_argument("--lacuna", type=float, default=0.5, help="s: buraco ate isso e ligado em linha reta")
    g.add_argument("--escala-com", action="store_true", help="o tamanho acompanha (mao chega perto, cresce)")
    g.add_argument("--tolerancia", type=float, default=1.0, help="px: erro maximo ao enxugar keyframes")
    g.add_argument("--espelhado", action="store_true", help="video de selfie espelhado: troca os lados")
    g.add_argument("--imagem", help="objeto: PNG (com transparencia) ou JPG")
    g.add_argument("--altura", type=int, help="objeto: altura do objeto na tela, em px (padrao 16%% do quadro)")
    g.add_argument("--rotulo", help="objeto: nome na timeline")
    g.add_argument("--surge", type=float, default=0.15, help="objeto: fade de entrada e saida (s)")
    g = ap.add_argument_group("eventos")
    g.add_argument("--tipos", default="gestos,expressoes,objetos,sons",
                   help="gestos,expressoes,objetos,sons,maos")
    g.add_argument("--minimo", type=float, default=0.25, help="duracao minima de um evento (s)")
    g.add_argument("--json", action="store_true")
    a = ap.parse_args()

    raiz, publico, slug = raizes(a.config)
    sys.path.insert(0, str(raiz))
    from motioncore import rastreio as R
    from motioncore.ffbin import ffmpeg as _ff
    cfg, recuo = ler_config(a.config)
    if a.acao == "gerar":
        cmd_gerar(a, cfg, raiz, publico, slug, _ff())
        return 0
    rs = Rastreios(publico, slug, cfg, R)
    if a.acao == "listar":
        cmd_listar(rs)
        return 0
    if a.acao == "eventos":
        cmd_eventos(a, rs, R)
        return 0
    if a.acao in ("pontos", "ver", "recortar-objeto") and a.em is None:
        raise SystemExit(f"{a.acao} precisa de --em SEGUNDO.")
    if a.acao == "pontos":
        cmd_pontos(a, rs, R, cfg)
        return 0
    if a.acao == "ver":
        cmd_ver(a, rs, R, raiz, publico, slug, cfg)
        return 0
    if a.acao == "recortar-objeto":
        cmd_recortar(a, rs, R, raiz, publico, slug, cfg, _ff())
        return 0
    if not a.ponto:
        raise SystemExit(f"{a.acao} precisa de --ponto grupo.parte (ex.: mao_direita.palma).")
    if a.acao == "seguir":
        if not a.item:
            raise SystemExit("seguir precisa de --item ID do b-roll.")
        mudou = cmd_seguir(a, rs, R, cfg)
    else:
        if not a.imagem:
            raise SystemExit("objeto precisa de --imagem arquivo.png")
        a.largura = a.largura if "--largura" in sys.argv else None
        mudou = cmd_objeto(a, rs, R, raiz, publico, slug, cfg)
    if mudou:
        gravar_config(a.config, cfg, recuo)
        print(f"gravado {a.config} - recarregue o editor (/p/{slug}) antes de mexer nele")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
