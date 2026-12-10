"""
desenhos.py — os 16 efeitos.

Cada efeito e uma funcao `ef(q)` que desenha UM quadro no canvas `q.c` (ja
escalado pro espaco logico 1080x1920). Efeito opaco desenha o quadro do video
inteiro (com o que ele fizer com a imagem); efeito de sobreposicao so desenha
o que vai por cima e deixa o resto transparente — ai o zoom e a cor do proprio
Klipe continuam valendo por baixo.

Os tempos de entrada sao fixos (a animacao nao fica lenta num item longo); o
que sobra o efeito segura, e os que tem volta natural voltam no fim.
"""
from __future__ import annotations

import math
import re

import numpy as np
import skia
from PIL import Image, ImageFilter

from .comum import (BEB, COR, GB, GOB, GS, GX, LINEAR, MM, MSB, PF, PFI, H, W, P, camada, cobrir, coracao,
                    cor, ei, eio, eo, fonte, img_np, img_pm, impar, lim, linhas, marcado, quad, quadro_img,
                    quebrar, sombra, texto, tilt, vidro, volta)


def tempos_fotos(q) -> list[float]:
    """Campo `fotos` do item: de que segundos do video tirar as fotos dos
    cartoes/miniaturas, separados por espaco ("19 22 26.5"). Vazio = o efeito
    escolhe sozinho (espalhado pelo video, fora do comeco)."""
    return [float(x) for x in re.findall(r"\d+(?:\.\d+)?", str(q.tx.get("fotos") or ""))]


# ── utilidades de quadro (no tamanho de verdade) ─────────────────────────
def superficie(q):
    arr = np.zeros((q.h, q.w, 4), np.uint8)
    s = skia.Surface(arr, colorType=skia.kRGBA_8888_ColorType, alphaType=skia.kPremul_AlphaType)
    c = s.getCanvas()
    c.scale(q.S, q.S)
    return arr, s, c


def por_tras(q, fr, mt, desenhar):
    """Desenha algo ATRAS da pessoa: camada propria, e a pessoa volta por cima pela mascara."""
    lay, s2, c2 = superficie(q)
    desenhar(c2)
    del c2, s2
    a = lay[..., 3:4].astype(np.float32) / 255
    bg = fr.astype(np.float32) * (1 - a) + lay[..., :3].astype(np.float32)
    m = (mt.astype(np.float32) / 255)[..., None]
    return (fr.astype(np.float32) * m + bg * (1 - m)).clip(0, 255).astype(np.uint8)


def pessoa_sobre(fundo, fr, mt):
    m = (mt.astype(np.float32) / 255)[..., None]
    return (fr.astype(np.float32) * m + fundo.astype(np.float32) * (1 - m)).clip(0, 255).astype(np.uint8)


def pessoa_rgba(fr, mt):
    a = mt.astype(np.float32)[..., None] / 255
    rgb = (fr.astype(np.float32) * a).astype(np.uint8)        # pre-multiplicado
    return np.concatenate([rgb, mt[..., None]], 2)


def saida(q, d=0.15):
    """1 -> 0 nos ultimos `d` segundos do item (para o que some no fim)."""
    return 1.0 - eio((q.tl - (q.dur - d)) / d)


def zoom_radial(c, img, cx, cy, z, rastro, alfa=1.0):
    """Zoom em (cx, cy) com borrao radial: copias levemente maiores por cima."""
    n = 7 if rastro > 0.005 else 1
    for k in range(n):
        zk = z * (1 + rastro * k / max(1, n - 1))
        c.save()
        c.translate(cx, cy)
        c.scale(zk, zk)
        c.translate(-cx, -cy)
        quadro_img(c, img, alfa if k == 0 else alfa / (k + 1.2))
        c.restore()


# ══ 01 parede de manchetes ═══════════════════════════════════════════════
PAPEL = (244, 240, 230)


def recorte_jornal(c, x, y, w, cab, lns, tam=64, alfa=1.0, rot=0.0, esc=1.0, medir=False):
    """Recorte de jornal: cabecalho pequeno e a manchete; linha com *asteriscos* ganha marca-texto."""
    lns = [marcado(s) for s in lns] or [("", False)]
    fh0 = fonte(PF, tam)
    larg = max(fh0.measureText(s) for s, _ in lns)
    if larg > w - 60:
        tam = tam * (w - 60) / larg
    fcab, fh = fonte(GS, 21), fonte(PF, tam)
    h = 64 + len(lns) * tam * 1.08 + 30
    if medir:
        return h, tam
    c.save()
    c.translate(x + w / 2, y + h / 2)
    c.rotate(rot)
    c.scale(esc, esc)
    c.translate(-w / 2, -h / 2)
    rr = skia.RRect.MakeRectXY(skia.Rect(0, 0, w, h), 4, 4)
    sombra(c, rr, 14, 20, 140 * alfa)
    c.drawRRect(rr, P(Color=cor(*PAPEL, 255 * alfa)))
    texto(c, cab, 28, 44, fcab, cor(110, 104, 96, 255 * alfa))
    c.drawLine(28, 56, w - 28, 56, P(Color=cor(0, 0, 0, 40 * alfa), StrokeWidth=1.5))
    yy = 56 + tam * 1.0
    for s, dest in lns:
        if dest:
            lw = fh.measureText(s)
            c.drawRect(skia.Rect(24, yy - tam * 0.62, 24 + lw + 10, yy + tam * 0.16), P(Color=cor(255, 210, 63, 255 * alfa)))
        texto(c, s, 28, yy, fh, cor(18, 18, 18, 255 * alfa))
        yy += tam * 1.08
    c.restore()
    return h, tam


def card_comentario(c, x, y, w, nome, msg, alfa, esc=1.0, rot=0.0):
    fm = fonte(MM, 26)
    if fm.measureText(msg) > w - 52:
        fm = fonte(MM, 26 * (w - 52) / fm.measureText(msg))
    h = 112
    c.save()
    c.translate(x + w / 2, y + h / 2)
    c.rotate(rot)
    c.scale(esc, esc)
    c.translate(-w / 2, -h / 2)
    rr = skia.RRect.MakeRectXY(skia.Rect(0, 0, w, h), 18, 18)
    sombra(c, rr, 10, 16, 120 * alfa)
    c.drawRRect(rr, P(Color=cor(255, 255, 255, 255 * alfa)))
    c.drawCircle(38, 40, 18, P(Color=cor(46, 196, 182, 255 * alfa)))
    texto(c, nome, 66, 46, fonte(GB, 24), cor(20, 20, 20, 255 * alfa))
    texto(c, msg, 26, 90, fm, cor(40, 40, 40, 255 * alfa))
    c.restore()


def card_reel(c, img, x, y, w, h, titulo, sub, alfa=1.0, rot=0.0, esc=1.0, borr=0.0):
    c.save()
    c.translate(x + w / 2, y + h / 2)
    c.rotate(rot)
    c.scale(esc, esc)
    c.translate(-w / 2, -h / 2)
    rr = skia.RRect.MakeRectXY(skia.Rect(0, 0, w, h), 20, 20)
    sombra(c, rr, 12, 18, 150 * alfa)
    camada(c, alfa, borr, borr)
    c.save()
    c.clipRRect(rr, True)
    cobrir(c, img, (0, 0, w, h))
    g = skia.GradientShader.MakeLinear([skia.Point(0, h * 0.45), skia.Point(0, h)], [cor(0, 0, 0, 0), cor(0, 0, 0, 220)])
    c.drawRect(skia.Rect(0, 0, w, h), P(Shader=g))
    c.restore()
    c.drawRRect(rr, P(Color=cor(255, 196, 26), Style=skia.Paint.kStroke_Style, StrokeWidth=4))
    pl = skia.Path()
    cx, cy = w / 2, h * 0.42
    c.drawCircle(cx, cy, 34, P(Color=cor(0, 0, 0, 120)))
    pl.moveTo(cx - 11, cy - 17)
    pl.lineTo(cx + 18, cy)
    pl.lineTo(cx - 11, cy + 17)
    pl.close()
    c.drawPath(pl, P(Color=cor(255, 255, 255)))
    ft = fonte(GX, 38)
    if ft.measureText(titulo) > w - 40:
        ft = fonte(GX, 38 * (w - 40) / ft.measureText(titulo))
    texto(c, titulo, 22, h - 52, ft, cor(255, 196, 26))
    texto(c, sub, 22, h - 20, fonte(GS, 24), cor(255, 255, 255, 220))
    c.restore()
    c.restore()


def _partes_manchete(q):
    r1 = linhas(q.tx.get("recorte1"))
    r2 = linhas(q.tx.get("recorte2"))
    rl = linhas(q.tx.get("reel"))
    cm = linhas(q.tx.get("comentario"))
    mf = linhas(q.tx.get("manchete"))
    return r1, r2, rl, cm, mf


def manchetes_cartoes(c, q, tl, atras):
    """atras=True: os de fundo (vao por tras da pessoa)."""
    r1, r2, rl, cm, mf = _partes_manchete(q)

    def ent(t0):
        p = (tl - t0) / 0.22
        return lim(p / 0.5), 1.18 - 0.18 * volta(p, 1.6)

    if atras:
        a, e = ent(0.08)
        if a > 0 and r1:
            recorte_jornal(c, 40, 170, 400, r1[0], r1[1:], 52, a, -5, e)
        a, e = ent(0.20)
        if a > 0 and rl:
            ts = tempos_fotos(q)
            capa = q.F.fotos(1, 260, 400, ts)[0] if ts else q.F.fotos(2, 260, 400)[1]
            card_reel(c, capa, 770, 250, 260, 400, rl[0], rl[1] if len(rl) > 1 else "",
                      a, 6, e, borr=2.5)
        a, e = ent(0.30)
        if a > 0 and r2:
            recorte_jornal(c, 700, 780, 350, r2[0], r2[1:], 40, a * 0.9, 4, e)
    else:
        a, e = ent(0.40)
        if a > 0 and cm:
            card_comentario(c, 34, 450, 540, cm[0], cm[1] if len(cm) > 1 else "", a, e, -3)
        a, e = ent(0.52)
        if a > 0 and mf:
            recorte_jornal(c, 150, 1560, 780, mf[0], mf[1:], 92, a, -2, e)


def alvo_manchete(q):
    """Centro da linha marcada da manchete da frente (onde o mergulho entra)."""
    mf = linhas(q.tx.get("manchete"))
    if len(mf) < 2:
        return None
    lns = mf[1:]
    _, tam = recorte_jornal(None, 150, 1560, 780, mf[0], lns, 92, medir=True)
    k = next((i for i, s in enumerate(lns) if marcado(s)[1]), len(lns) - 1)
    s = marcado(lns[k])[0]
    x = 150 + 28 + fonte(PF, tam).measureText(s) / 2
    y = 1560 + 56 + tam * (1.0 + 1.08 * k) - 0.25 * tam
    return x, y


def ef_manchetes(q):
    fr = por_tras(q, q.fr, q.mt, lambda cc: manchetes_cartoes(cc, q, q.tl, True))
    quadro_img(q.c, img_np(fr))
    manchetes_cartoes(q.c, q, q.tl, False)


# ══ 02 zoom que atravessa ════════════════════════════════════════════════
def ef_atravessa(q):
    c, tl, dur = q.c, q.tl, q.dur
    meio = min(0.30, dur * 0.45)
    alvo = alvo_manchete(q)
    if tl < meio:
        p = ei(tl / meio)
        if alvo is not None:
            fr2 = por_tras(q, q.fr, q.mt, lambda cc: manchetes_cartoes(cc, q, 9, True))
            lay, s3, c3 = superficie(q)
            quadro_img(c3, img_np(fr2))
            manchetes_cartoes(c3, q, 9, False)
            del c3, s3
            img, (tx_, ty_) = img_pm(lay), alvo
        else:
            img = img_np(q.fr)
            tx_, ty_ = q.F.cab(q.f)
        zoom_radial(c, img, tx_, ty_, 1 + 14 * p, 0.22 * p)
        c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(*PAPEL, 255 * lim((p - 0.55) / 0.45))))
    else:
        p = eo((tl - meio) / max(0.05, dur - meio))
        zoom_radial(c, img_np(q.fr), W / 2, 0.55 * H, 2.2 - 1.2 * p, 0.25 * (1 - p))
        c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(*PAPEL, 255 * (1 - lim(p / 0.45)))))


# ══ 03 vertigem ══════════════════════════════════════════════════════════
def ef_vertigem(q):
    """Dolly zoom: o fundo avanca enquanto a pessoa fica do mesmo tamanho; volta no fim."""
    c, tl, dur = q.c, q.tl, q.dur
    if "placa" not in q.cache:
        q.cache["placa"] = img_np(q.F.placa)
    placa = q.cache["placa"]
    ida = eio(tl / max(0.3, 0.75 * dur))
    vem = 1 - eio((tl - (dur - 0.28)) / 0.28)
    z = 1 + 0.32 * ida * vem
    cx, cy = q.F.cab(q.f)
    zoom_radial(c, placa, cx, cy, z, 0.05 * math.sin(math.pi * lim(tl / max(0.3, 0.75 * dur))) * vem)
    a = 170 * lim(tl / 0.5) * vem
    g = skia.GradientShader.MakeRadial(skia.Point(cx, cy), 1100, [cor(0, 0, 0, 0), cor(0, 0, 0, a)], [0.45, 1.0])
    c.drawRect(skia.Rect(0, 0, W, H), P(Shader=g))
    quadro_img(c, img_pm(pessoa_rgba(q.fr, q.mt)))


# ══ 04 tela verde ════════════════════════════════════════════════════════
VERDE = np.array([24, 178, 74], np.float32)


def ef_tela_verde(q):
    tl, fr, mt = q.tl, q.fr, q.mt
    leit = q.F.extra("fundo", q.tx.get("fundo"), float(q.tx.get("fundo_inicio") or 0), q.w, q.h)
    if leit is not None:
        fundo = leit.get(q.f).astype(np.float32) * 0.78
    else:
        y = np.linspace(0, 1, q.h, dtype=np.float32)[:, None, None]
        fundo = np.broadcast_to((1 - y) * np.array([30, 60, 90], np.float32) + y * np.array([10, 14, 22], np.float32),
                                (q.h, q.w, 3)).copy()
    # O piscar de verde e opcional (campo `verde`, em segundos). Ligado por
    # padrao ele parecia defeito: pausado, o quadro e um verde chapado.
    try:
        verde = max(0.0, float(str(q.tx.get("verde") or 0).replace(",", ".")))
    except ValueError:
        verde = 0.0
    if verde > 0:
        if tl < verde:
            fundo = np.broadcast_to(VERDE, fundo.shape)
        elif tl < verde + 0.08:
            k = lim((tl - verde) / 0.08)
            fundo = fundo * k + VERDE * (1 - k)
    else:
        # sem verde: o fundo novo entra dissolvendo por tras da pessoa
        k = eio(tl / 0.18)
        if k < 1:
            fundo = fundo * k + fr.astype(np.float32) * (1 - k)
    out = pessoa_sobre(fundo, fr, mt).astype(np.float32)
    volta_ = eio((tl - (q.dur - 0.12)) / 0.12)
    if volta_ > 0:
        out = out * (1 - volta_) + fr.astype(np.float32) * volta_
    quadro_img(q.c, img_np(out.clip(0, 255).astype(np.uint8)))


# ══ 05 celular (ao vivo) ═════════════════════════════════════════════════
CORES_AV = [(46, 196, 182), (255, 122, 89), (120, 140, 255), (255, 196, 26), (230, 90, 160), (90, 200, 120)]


def ef_celular(q):
    c, tl, dur, S = q.c, q.tl, q.dur, q.S
    ent = eo(tl / 0.28)
    sai = ei((tl - (dur - 0.16)) / 0.16)
    pw, ph = 370, 760
    x = 205 - 520 * (1 - ent) - 520 * sai
    y = 1210 + 120 * (1 - ent)
    rot = -7 + 9 * (1 - ent)
    c.save()
    c.translate(x, y)
    c.rotate(rot)
    c.translate(-pw / 2, -ph / 2)
    corpo = skia.RRect.MakeRectXY(skia.Rect(0, 0, pw, ph), 64, 64)
    sombra(c, corpo, 26, 34, 170)
    g = skia.GradientShader.MakeLinear([skia.Point(0, 0), skia.Point(pw, ph)], [cor(70, 72, 78), cor(18, 18, 20)])
    c.drawRRect(corpo, P(Shader=g))
    for yy, hh in [(170, 70), (260, 110)]:
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(-5, yy, 2, yy + hh), 3, 3), P(Color=cor(40, 40, 44)))
    tela = skia.RRect.MakeRectXY(skia.Rect(13, 13, pw - 13, ph - 13), 52, 52)
    c.save()
    c.clipRRect(tela, True)
    c.drawRect(skia.Rect(0, 0, pw, ph), P(Color=cor(10, 10, 12)))
    sw, sh_ = pw - 26, ph - 26
    c.save()
    c.translate(13, 13)
    leit = q.F.extra("tela", q.tx.get("tela"), float(q.tx.get("tela_inicio") or 0),
                     max(2, int(sw * S) // 2 * 2), max(2, int(sh_ * S) // 2 * 2))
    if leit is not None:
        c.drawImageRect(img_np(leit.get(q.f)), skia.Rect(0, 0, sw, sh_), LINEAR)
    else:
        cobrir(c, img_np(q.fr), (0, 0, sw, sh_))
    gg = skia.GradientShader.MakeLinear([skia.Point(0, sh_ * 0.45), skia.Point(0, sh_)], [cor(0, 0, 0, 0), cor(0, 0, 0, 200)])
    c.drawRect(skia.Rect(0, 0, sw, sh_), P(Shader=gg))
    gt = skia.GradientShader.MakeLinear([skia.Point(0, 0), skia.Point(0, 160)], [cor(0, 0, 0, 120), cor(0, 0, 0, 0)])
    c.drawRect(skia.Rect(0, 0, sw, 160), P(Shader=gt))
    # selo AO VIVO e publico
    selo = str(q.tx.get("selo") or "").strip()
    xx = 26
    if selo:
        fs = fonte(GX, 21)
        wsel = fs.measureText(selo) + 28
        pisca = 0.55 + 0.45 * (0.5 + 0.5 * math.cos(tl * 2 * math.pi * 1.2))
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(xx, 62, xx + wsel, 98), 8, 8), P(Color=cor(255, 38, 72)))
        texto(c, selo, xx + 14, 88, fs, cor(255, 255, 255, 255 * pisca))
        xx += wsel + 10
    pub = str(q.tx.get("publico") or "").strip()
    if pub:
        fp = fonte(GB, 21)
        wp = fp.measureText(pub) + 50
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(xx, 62, xx + wp, 98), 8, 8), P(Color=cor(0, 0, 0, 120)))
        olho = skia.Path()
        ox, oy = xx + 20, 80
        olho.moveTo(ox - 10, oy)
        olho.quadTo(ox, oy - 9, ox + 10, oy)
        olho.quadTo(ox, oy + 9, ox - 10, oy)
        c.drawPath(olho, P(Color=cor(255, 255, 255), Style=skia.Paint.kStroke_Style, StrokeWidth=2.2))
        c.drawCircle(ox, oy, 3.4, P(Color=cor(255, 255, 255)))
        texto(c, pub, xx + 36, 88, fp, cor(255, 255, 255))
    # comentarios subindo
    coms = linhas(q.tx.get("comentarios"))
    fn_, fm_ = fonte(GB, 22), fonte(MM, 22)
    base_y = sh_ - 128
    vis = []
    for j, ln in enumerate(coms):
        t0 = 0.30 + 0.42 * j
        if tl >= t0:
            vis.append((j, ln, t0))
    for k, (j, ln, t0) in enumerate(reversed(vis)):
        if k > 4:
            break
        nome, _, msg = ln.partition(":")
        if not msg:
            nome, msg = "", ln
        p = eo((tl - t0) / 0.22)
        subir = k * 58 + (1 - p) * 30
        al = p * (1 if k < 3 else lim(1 - (k - 2) * 0.45))
        yy = base_y - subir
        c.drawCircle(42, yy - 8, 15, P(Color=cor(*CORES_AV[j % len(CORES_AV)], 255 * al)))
        wn = texto(c, nome.strip(), 66, yy, fn_, cor(255, 255, 255, 255 * al)) if nome else 0
        resto = sw - 80 - wn - 8
        m = msg.strip()
        while m and fm_.measureText(m) > resto:
            m = m[:-2] + "…" if len(m) > 2 else ""
        texto(c, m, 66 + wn + (8 if nome else 0), yy, fm_, cor(255, 255, 255, 235 * al))
    # caixa de comentar e coracoes
    c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(20, sh_ - 84, sw - 80, sh_ - 34), 25, 25),
                P(Color=cor(255, 255, 255, 150), Style=skia.Paint.kStroke_Style, StrokeWidth=2))
    texto(c, "Comentar…", 42, sh_ - 50, fonte(GS, 21), cor(255, 255, 255, 170))
    c.drawPath(coracao(sw - 44, sh_ - 62, 12), P(Color=cor(255, 255, 255), Style=skia.Paint.kStroke_Style, StrokeWidth=2.6))
    for k in range(6):
        t0 = 0.25 + k * 0.33
        u = (tl - t0) / 1.4
        if 0 < u < 1:
            hx = sw - 44 + 22 * math.sin(u * 7 + k)
            hy = sh_ - 100 - 380 * eo(u)
            col = [cor(255, 48, 64, 255 * (1 - u)), cor(255, 120, 170, 255 * (1 - u)), cor(255, 196, 26, 255 * (1 - u))][k % 3]
            c.drawPath(coracao(hx, hy, 10 + 3 * (k % 2)), P(Color=col))
    c.restore()
    c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(sw / 2 - 50 + 13, 30, sw / 2 + 50 + 13, 62), 16, 16), P(Color=cor(0, 0, 0)))
    c.restore()
    refl = skia.GradientShader.MakeLinear([skia.Point(0, 0), skia.Point(pw, ph * 0.6)], [cor(255, 255, 255, 40), cor(255, 255, 255, 0)])
    c.drawRRect(tela, P(Shader=refl))
    c.restore()


# ══ 06 zoom digital (segue a cabeca, camera na mao) ══════════════════════
CENTRO_ROSTO = (0.50 * W, 0.47 * H)


def ef_zoom_digital(q):
    c, tl, f = q.c, q.tl, q.f
    k = eio((tl - 0.04) / 0.40)
    z = 1 + 0.60 * k
    A = np.array(CENTRO_ROSTO)
    p = A + (q.F.cam(f) - A) * k
    tau = 2 * math.pi
    sx = (9 * math.sin(tau * 1.3 * tl) + 5 * math.sin(tau * 2.7 * tl + 1.1) + 2.2 * math.sin(tau * 5.9 * tl + .3)) * k
    sy = (7 * math.sin(tau * 1.1 * tl + .6) + 4.2 * math.sin(tau * 3.1 * tl + 2.0) + 1.8 * math.sin(tau * 6.3 * tl)) * k
    rot = 0.6 * math.sin(tau * 0.8 * tl + .4) * k
    zz = z * (1 + 0.02 * k)
    mg = 12 * k
    tx = lim(A[0] - zz * p[0] + sx, W - zz * W + mg, -mg)
    ty = lim(A[1] - zz * p[1] + sy, H - zz * H + mg, -mg)
    c.save()
    c.translate(W / 2, H / 2)
    c.rotate(rot)
    c.translate(-W / 2, -H / 2)
    c.translate(tx, ty)
    c.scale(zz, zz)
    quadro_img(c, img_np(q.fr))
    c.restore()
    g = skia.GradientShader.MakeLinear([skia.Point(0, 0.62 * H), skia.Point(0, H)], [cor(0, 0, 0, 0), cor(0, 0, 0, 165)])
    c.drawRect(skia.Rect(0, 0.62 * H, W, H), P(Shader=g))
    ent = eo(tl / 0.30)
    alfa = 255 * lim(tl / 0.08)
    cab = q.F.cab(f)
    fx, fy = tx + zz * cab[0], ty + zz * cab[1]
    bw, bh = 0.40 * W * zz * (1.25 - 0.25 * ent), 0.30 * H * zz * (1.25 - 0.25 * ent)
    x0, y0, x1, y1 = fx - bw / 2, fy - bh / 2, fx + bw / 2, fy + bh / 2
    pc = P(Color=cor(255, 255, 255, alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=5, StrokeCap=skia.Paint.kSquare_Cap)
    for (px, py, ax, ay) in [(x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)]:
        c.drawLine(px, py, px + ax * 58, py, pc)
        c.drawLine(px, py, px, py + ay * 58, pc)
    yb = 0.885 * H
    ah = lim(tl / 0.1)
    rotulo = str(q.tx.get("rotulo") or "REC")
    if (tl * 2.0) % 1.0 < 0.62:
        c.drawCircle(62, yb - 11, 11, P(Color=cor(255, 59, 48, 255 * ah)))
    wr = texto(c, rotulo, 84, yb, fonte(GB, 33), cor(255, 255, 255, 255 * ah))
    tt = q.t_abs
    mm_, ss_ = divmod(int(tt), 60)
    texto(c, "00:%02d:%02d:%02d" % (mm_, ss_, int((tt % 1) * 30)), 84 + wr + 22, yb, fonte(GS, 31),
          cor(255, 255, 255, 215 * ah))
    r0, r1 = 482, 772
    texto(c, "1x", r0 - 14, yb - 2, fonte(GS, 25), cor(255, 255, 255, 170 * ah), "d")
    texto(c, "2x", r1 + 14, yb - 2, fonte(GS, 25), cor(255, 255, 255, 170 * ah))
    for kk in range(21):
        x = r0 + (r1 - r0) * kk / 20
        hh = 22 if kk % 5 == 0 else 12
        c.drawLine(x, yb - 11 - hh / 2, x, yb - 11 + hh / 2, P(Color=cor(255, 255, 255, 140 * ah), StrokeWidth=2.2))
    xm = r0 + (r1 - r0) * (z - 1.0)
    la = cor(255, 176, 32, 255 * ah)
    c.drawLine(xm, yb - 32, xm, yb + 10, P(Color=la, StrokeWidth=4))
    tri = skia.Path()
    tri.moveTo(xm - 11, yb - 44)
    tri.lineTo(xm + 11, yb - 44)
    tri.lineTo(xm, yb - 30)
    tri.close()
    c.drawPath(tri, P(Color=la))
    w = texto(c, "%.2f" % z, 838, yb + 10, fonte(GX, 70), cor(255, 255, 255, 255 * ah))
    texto(c, "×", 838 + w + 8, yb + 6, fonte(GB, 46), la)


# ══ 07 recorte de papel ══════════════════════════════════════════════════
def papel(c, pts, col, seed, grade=False, alfa=1.0):
    pa = skia.Path()
    pa.addPoly([skia.Point(*p) for p in pts], True)
    sombra(c, pa, 8, 10, 110 * alfa)
    c.drawPath(pa, P(Color=cor(250, 248, 240, 255 * alfa), PathEffect=skia.DiscretePathEffect.Make(14, 7, seed)))
    c.save()
    c.drawPath(pa, P(Color=cor(*col, 255 * alfa), PathEffect=skia.DiscretePathEffect.Make(14, 5, seed + 1)))
    if grade:
        c.clipPath(pa, skia.ClipOp.kIntersect, True)
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        for x in np.arange(min(xs), max(xs), 36):
            c.drawLine(x, min(ys), x, max(ys), P(Color=cor(120, 160, 210, 110 * alfa), StrokeWidth=1.5))
        for y in np.arange(min(ys), max(ys), 36):
            c.drawLine(min(xs), y, max(xs), y, P(Color=cor(120, 160, 210, 110 * alfa), StrokeWidth=1.5))
    c.restore()


LETRAS_PAPEL = [  # fundo, tinta, fonte
    ((250, 250, 246), (25, 25, 25), PF), ((255, 205, 40), (20, 20, 20), GOB), ((22, 22, 22), (255, 255, 255), BEB),
    ((60, 110, 220), (255, 255, 255), GOB), ((232, 226, 210), (190, 30, 40), COR), ((255, 255, 255), (40, 90, 200), PF),
    ((200, 60, 50), (255, 240, 220), BEB), ((210, 200, 180), (20, 20, 20), PFI),
]


def letras_recortadas(c, lns, y0, tl, t_ini, tam=118):
    rng = np.random.default_rng(11)
    k = 0
    yy = y0
    for ln in lns:
        caixas = []
        for ch in ln:
            if ch == " ":
                caixas.append(None)
                continue
            fundo, tinta, fn = LETRAS_PAPEL[int(rng.integers(len(LETRAS_PAPEL)))]
            caixas.append((ch, fundo, tinta, fn, 0.9 + 0.25 * rng.random(), rng.uniform(-9, 9), rng.uniform(-8, 8)))
        larg = sum((fonte(cx[3], tam * cx[4]).measureText(cx[0]) + 34) if cx else 30 for cx in caixas)
        esc = min(1.0, (W - 70) / max(1, larg))
        t = tam * esc
        x = W / 2 - larg * esc / 2
        for cx in caixas:
            if cx is None:
                x += 30 * esc
                continue
            ch, fundo, tinta, fn, fe, rot, dy = cx
            f = fonte(fn, t * fe)
            lw = f.measureText(ch) + 22 * esc
            p = (tl - t_ini - 0.035 * k) / 0.14
            k += 1
            if p > 0:
                e = 0.4 + 0.6 * volta(p, 2.4)
                c.save()
                c.translate(x + lw / 2, yy + dy * esc)
                c.rotate(rot + 12 * (1 - eo(p)))
                c.scale(e, e)
                hh = t * 1.12
                rr = skia.Path()
                rr.addRect(skia.Rect(-lw / 2, -hh / 2, lw / 2, hh / 2))
                sombra(c, rr, 6, 6, 120)
                c.drawPath(rr, P(Color=cor(*fundo), PathEffect=skia.DiscretePathEffect.Make(9, 2.2, k)))
                texto(c, ch, 0, t * 0.36, f, cor(*tinta), "c")
                c.restore()
            x += lw + 12 * esc
        yy += tam * esc * 1.3


def ef_recorte_papel(q):
    """Pessoa recortada em papel (borda branca) sobre colagem de papeis rasgados."""
    tl, fr, mt, S = q.tl, q.fr, q.mt, q.S
    ent = eo(tl / 0.16)
    lay, s2, c = superficie(q)
    quadro_img(c, img_np((fr.astype(np.float32) * 0.55).astype(np.uint8)))
    c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(14, 14, 14, 140)))
    sl = 220 * (1 - ent)
    papel(c, [(-40, 430 - sl), (560, 400 - sl), (600, 1050 - sl), (-40, 1100 - sl)], (246, 246, 240), 3, grade=True)
    papel(c, [(-40 + sl, 760), (W + 40 + sl, 690), (W + 40 + sl, 1010), (-40 + sl, 1080)], (255, 200, 40), 5)
    papel(c, [(700, 250 + sl), (W + 40, 220 + sl), (W + 40, 640 + sl), (760, 680 + sl)], (196, 168, 120), 9)
    del c, s2
    fundo = lay[..., :3]
    h, w = mt.shape
    m = Image.fromarray(mt)
    borda = np.asarray(m.resize((max(2, w // 2), max(2, h // 2))).filter(ImageFilter.MaxFilter(impar(27 * S)))
                       .filter(ImageFilter.GaussianBlur(max(0.5, 1.2 * S))).resize((w, h), Image.BILINEAR), np.float32)[..., None] / 255
    sombra_b = np.asarray(Image.fromarray((borda[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1, 10 * S))),
                          np.float32)[..., None] / 255
    sombra_b = np.roll(sombra_b, (int(round(14 * S)), int(round(8 * S))), (0, 1))
    f = fundo.astype(np.float32) * (1 - 0.55 * sombra_b * ent)
    f = f * (1 - borda * ent) + np.array([250, 250, 246], np.float32) * borda * ent
    # recorte um pouco pra dentro: a beirada da mascara traz 1 ou 2 linhas do
    # fundo, que sobre a borda branca viravam um fio escuro no alto da cabeca
    mm = np.asarray(m.filter(ImageFilter.MinFilter(impar(9 * S))).filter(ImageFilter.GaussianBlur(max(0.5, 1.0 * S))),
                    np.float32)[..., None] / 255
    out = (fr.astype(np.float32) * mm + f * (1 - mm)).clip(0, 255).astype(np.uint8)
    quadro_img(q.c, img_np(out))
    lns = [s.upper() if q.tx.get("maiusculas", True) else s for s in linhas(q.tx.get("texto"))]
    if lns:
        tam = 104
        y0 = 1560 if len(lns) <= 2 else 1560 - (len(lns) - 2) * tam * 1.3
        letras_recortadas(q.c, lns, y0, tl, 0.18, tam)


# ══ 08 mundo de interface ════════════════════════════════════════════════
def ef_interface(q):
    c, tl = q.c, q.tl
    fim = saida(q)
    if fim <= 0:
        return

    def ent(t0, d=0.2):
        p = (tl - t0) / d
        return lim(p / 0.5) * fim, (0.7 + 0.3 * volta(p, 1.7)) * (0.92 + 0.08 * fim)

    def bob(fase):
        return 6 * math.sin(2 * math.pi * (tl * 0.9 + fase))

    chat = str(q.tx.get("chat") or "").strip()
    a, e = ent(0.02)
    if a > 0 and chat:
        fch = fonte(GB, 34)
        if fch.measureText(chat) > 560:
            fch = fonte(GB, 34 * 560 / fch.measureText(chat))
        wch = fch.measureText(chat) + 72
        c.save()
        tilt(c, 300, 230, math.radians(14))
        c.translate(300, 230 + bob(0))
        c.scale(e, e)
        c.translate(-300, -230)
        rr = skia.RRect.MakeRectXY(skia.Rect(60, 175, 60 + wch, 285), 34, 34)
        sombra(c, rr, 12, 18, 140 * a)
        c.drawRRect(rr, P(Color=cor(255, 255, 255, 255 * a)))
        texto(c, chat, 96, 243, fch, cor(20, 20, 20, 255 * a))
        c.restore()
    prog = str(q.tx.get("progresso") or "").strip()
    a, e = ent(0.16)
    if a > 0 and prog:
        c.save()
        tilt(c, 790, 400, math.radians(-16))
        c.translate(790, 400 + bob(0.3))
        c.scale(e, e)
        c.translate(-790, -400)
        X0 = 560
        vidro(c, X0, 335, 470, 130, 24, a)
        pr = eo((tl - 0.2) / 0.55)
        fpg = fonte(GS, 27)
        if fpg.measureText(prog) > 330:
            fpg = fonte(GS, 27 * 330 / fpg.measureText(prog))
        texto(c, prog, X0 + 30, 388, fpg, cor(255, 255, 255, 230 * a))
        texto(c, "%d%%" % int(round(100 * pr)), X0 + 440, 388, fonte(GX, 30), cor(255, 196, 26, 255 * a), "d")
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(X0 + 30, 415, X0 + 440, 431), 8, 8), P(Color=cor(255, 255, 255, 40 * a)))
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(X0 + 30, 415, X0 + 30 + 410 * pr, 431), 8, 8), P(Color=cor(255, 196, 26, 255 * a)))
        c.restore()
    pn = linhas(q.tx.get("painel"))
    a, e = ent(0.30)
    if a > 0 and pn:
        c.save()
        tilt(c, 170, 1040, math.radians(20))
        c.translate(170, 1040 + bob(0.6))
        c.scale(e, e)
        c.translate(-170, -1040)
        X0 = 22
        vidro(c, X0, 900, 296, 280, 26, a)
        texto(c, pn[0], X0 + 26, 950, fonte(GX, 30), cor(255, 196, 26, 255 * a))
        if len(pn) > 1:
            texto(c, pn[1], X0 + 26, 984, fonte(GS, 23), cor(255, 255, 255, 190 * a))
        cores = [(46, 196, 182), (255, 122, 89), (120, 140, 255), (255, 196, 26)]
        for j in range(4):
            c.drawCircle(X0 + 56 + j * 50, 1046, 24, P(Color=cor(*cores[j], 255 * a)))
            c.drawCircle(X0 + 56 + j * 50, 1046, 24, P(Color=cor(18, 20, 24, 255 * a), Style=skia.Paint.kStroke_Style, StrokeWidth=4))
        if len(pn) > 2:
            m = re.match(r"\s*(\d+)(.*)", pn[2])
            s = pn[2]
            if m:
                s = "%d%s" % (int(round(int(m.group(1)) * eo((tl - 0.35) / 0.4))), m.group(2))
            fb = fonte(GB, 30)
            if fb.measureText(pn[2]) > 250:
                fb = fonte(GB, 30 * 250 / fb.measureText(pn[2]))
            texto(c, s, X0 + 26, 1140, fb, cor(255, 255, 255, 255 * a))
        c.restore()
    faixa = str(q.tx.get("faixa") or "").strip()
    a, e = ent(0.42)
    if a > 0 and faixa:
        c.save()
        tilt(c, 540, 1770, 0, math.radians(18))
        c.translate(540, 1770 + bob(0.15))
        c.scale(e, e)
        c.translate(-540, -1770)
        vidro(c, 70, 1650, 940, 236, 26, a)
        texto(c, faixa, 100, 1696, fonte(GX, 26), cor(255, 255, 255, 220 * a))
        fotos = q.F.fotos(7, 112, 140, tempos_fotos(q))
        for j in range(7):
            x = 100 + j * 126
            rr = skia.RRect.MakeRectXY(skia.Rect(x, 1716, x + 112, 1856), 12, 12)
            c.save()
            c.clipRRect(rr, True)
            cobrir(c, fotos[j], (x, 1716, x + 112, 1856), a)
            c.restore()
            if j == 3:
                c.drawRRect(rr, P(Color=cor(255, 196, 26, 255 * a), Style=skia.Paint.kStroke_Style, StrokeWidth=4))
        c.restore()


# ══ 09 orbita ════════════════════════════════════════════════════════════
def orbita(c, q, frente, alfa):
    tl = q.tl
    tit = linhas(q.tx.get("cartoes"))
    n = 6
    fotos = q.F.fotos(n, 230, 386, tempos_fotos(q))
    giro = math.radians(-25 + 230 * eio(tl / max(0.95, 0.9 * q.dur)))
    ent = eo(tl / 0.25)
    R, cx, cy, f = 480 * (0.8 + 0.2 * ent), W / 2, 1310, 1500
    cw, ch = 230, 386
    itens = []
    for k in range(n):
        th = giro + k * 2 * math.pi / n
        itens.append((R * math.cos(th), th, k, R * math.sin(th)))
    itens.sort()
    for Z, th, k, X in itens:
        if (Z >= 0) != frente:
            continue
        tx, tz = math.cos(th), -math.sin(th)
        pts = []
        Yc = 150 * math.cos(th)
        for (u, v) in [(-cw / 2, -ch / 2), (cw / 2, -ch / 2), (cw / 2, ch / 2), (-cw / 2, ch / 2)]:
            Xp, Zp, Yp = X + u * tx, Z + u * tz, Yc + v
            s = f / (f - Zp)
            pts.append((cx + Xp * s, cy + Yp * s))
        costas = math.cos(th) < 0
        c.save()
        quad(c, cw, ch, pts)
        rr = skia.RRect.MakeRectXY(skia.Rect(0, 0, cw, ch), 22, 22)
        al = ent * alfa
        sombra(c, rr, 14, 18, 120 * al)
        c.save()
        c.clipRRect(rr, True)
        cobrir(c, fotos[k], (0, 0, cw, ch), al)
        g = skia.GradientShader.MakeLinear([skia.Point(0, ch * 0.5), skia.Point(0, ch)], [cor(0, 0, 0, 0), cor(0, 0, 0, 230 * al)])
        c.drawRect(skia.Rect(0, 0, cw, ch), P(Shader=g))
        if k < len(tit):
            ft = fonte(GX, 32)
            if ft.measureText(tit[k]) > cw - 30:
                ft = fonte(GX, 32 * (cw - 30) / ft.measureText(tit[k]))
            texto(c, tit[k], 18, ch - 26, ft, cor(255, 196, 26, 255 * al))
        if costas:
            c.drawRect(skia.Rect(0, 0, cw, ch), P(Color=cor(0, 0, 0, 120 * al)))
        c.restore()
        c.drawRRect(rr, P(Color=cor(255, 255, 255, 120 * al), Style=skia.Paint.kStroke_Style, StrokeWidth=3))
        c.restore()


def ef_orbita(q):
    fim = saida(q, 0.2)
    fr = por_tras(q, q.fr, q.mt, lambda cc: orbita(cc, q, False, fim))
    quadro_img(q.c, img_np(fr))
    orbita(q.c, q, True, fim)


# ══ 10 quebra de moldura ═════════════════════════════════════════════════
def icones_post(c, x, y, alfa):
    br = P(Color=cor(255, 255, 255, 255 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=4.5,
           StrokeCap=skia.Paint.kRound_Cap, StrokeJoin=skia.Paint.kRound_Join)
    c.drawPath(coracao(x, y, 17), br)
    y2 = y + 90
    c.drawCircle(x, y2, 20, br)
    bal = skia.Path()
    bal.moveTo(x - 14, y2 + 14)
    bal.lineTo(x - 22, y2 + 24)
    c.drawPath(bal, br)
    y3 = y2 + 90
    av = skia.Path()
    av.moveTo(x - 22, y3 - 4)
    av.lineTo(x + 22, y3 - 20)
    av.lineTo(x + 6, y3 + 22)
    av.lineTo(x - 2, y3 + 2)
    av.close()
    c.drawPath(av, br)
    for j in range(3):
        c.drawCircle(x - 12 + 12 * j, y3 + 84, 3.5, P(Color=cor(255, 255, 255, 255 * alfa)))


def ef_quebra_moldura(q):
    c, tl, dur, fr, mt = q.c, q.tl, q.dur, q.fr, q.mt
    ent = eio(tl / 0.30) * (1 - eio((tl - (dur - 0.30)) / 0.30))
    s = 1 - 0.22 * ent
    img = img_np(fr)
    camada(c, 1, 22 * ent, 22 * ent)
    c.save()
    c.translate(W / 2, H / 2)
    c.scale(1 + 0.25 * ent, 1 + 0.25 * ent)
    c.translate(-W / 2, -H / 2)
    quadro_img(c, img)
    c.restore()
    c.restore()
    c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(0, 0, 0, 190 * ent)))
    for (a0, a1, r0) in [(200, 232, 900), (300, 318, 1100), (20, 40, 1000), (110, 128, 950)]:
        pa = skia.Path()
        cx, cy = W / 2, 0.42 * H
        pa.moveTo(cx, cy)
        pa.lineTo(cx + r0 * math.cos(math.radians(a0)), cy + r0 * math.sin(math.radians(a0)))
        pa.lineTo(cx + r0 * math.cos(math.radians(a1)), cy + r0 * math.sin(math.radians(a1)))
        pa.close()
        c.drawPath(pa, P(Color=cor(255, 255, 255, 22 * ent)))
    cx0, cy0, cx1, cy1 = 76 * ent, 1140 * ent, W - 76 * ent, H - 140 * ent
    rr = skia.RRect.MakeRectXY(skia.Rect(cx0, cy0, cx1, cy1), 30 * ent, 30 * ent)
    sombra(c, rr, 24, 30, 170 * ent)

    def video_transf():
        c.translate(W / 2, H * 0.5)
        c.scale(s, s)
        c.translate(-W / 2, -H * 0.5)

    c.save()
    c.clipRRect(rr, True)
    c.save()
    video_transf()
    quadro_img(c, img)
    c.restore()
    g = skia.GradientShader.MakeLinear([skia.Point(0, cy1 - 330), skia.Point(0, cy1)], [cor(0, 0, 0, 0), cor(0, 0, 0, 200 * ent)])
    c.drawRect(skia.Rect(cx0, cy0, cx1, cy1), P(Shader=g))
    c.restore()
    a = lim((tl - 0.18) / 0.15) * lim(ent * 3 - 2)
    if a > 0:
        usuario = str(q.tx.get("usuario") or "").strip()
        ini = (usuario[:1] or "•").upper()
        c.drawCircle(cx0 + 62, cy1 - 132, 28, P(Color=cor(255, 196, 26, 255 * a)))
        texto(c, ini, cx0 + 62, cy1 - 121, fonte(GX, 30), cor(20, 20, 20, 255 * a), "c")
        w = texto(c, usuario, cx0 + 104, cy1 - 122, fonte(GB, 30), cor(255, 255, 255, 255 * a))
        sg = skia.RRect.MakeRectXY(skia.Rect(cx0 + 120 + w, cy1 - 154, cx0 + 230 + w, cy1 - 110), 12, 12)
        c.drawRRect(sg, P(Color=cor(255, 255, 255, 255 * a), Style=skia.Paint.kStroke_Style, StrokeWidth=2))
        texto(c, "Seguir", cx0 + 175 + w, cy1 - 124, fonte(GS, 24), cor(255, 255, 255, 255 * a), "c")
        fl = fonte(MM, 27)
        lns = quebrar(str(q.tx.get("legenda") or ""), fl, (cx1 - cx0) - 150)[:2]
        for j, ln in enumerate(lns):
            texto(c, ln, cx0 + 34, cy1 - 62 - 36 * (len(lns) - 1 - j), fl, cor(255, 255, 255, 230 * a))
        icones_post(c, cx1 - 62, cy1 - 450, a)
    c.save()
    c.clipRect(skia.Rect(0, 0, W, cy0 + 2))
    c.save()
    video_transf()
    quadro_img(c, img_pm(pessoa_rgba(fr, mt)))
    c.restore()
    c.restore()
    c.drawRRect(rr, P(Color=cor(255, 255, 255, 50 * ent), Style=skia.Paint.kStroke_Style, StrokeWidth=2))


# ══ 11 rabisco tremido ═══════════════════════════════════════════════════
def tremido(dev_pe, p):
    tr = skia.TrimPathEffect.Make(0, p) if p < 0.999 else None
    return skia.PathEffect.MakeCompose(dev_pe, tr) if tr is not None else dev_pe


# onde estava a cabeca quando os rabiscos foram desenhados (plano aberto)
_CAB_REF = (540.0, 920.0)


def ef_rabisco(q):
    c, tl, f = q.c, q.tl, q.f
    fim = saida(q, 0.12)
    if fim <= 0:
        return
    camada(c, fim)
    ferv = int(tl * 30 / 3)               # a linha "ferve" a cada 3 quadros
    desenho = eo(tl / 0.32)
    pts = q.F.contorno(f, afasta=6)
    if len(pts):
        pa = skia.Path()
        pa.moveTo(*pts[0])
        for p in pts[1:]:
            pa.lineTo(*p)
        for larg, col in [(16, cor(0, 0, 0, 60)), (8, cor(255, 255, 255, 245))]:
            pe = tremido(skia.DiscretePathEffect.Make(22, 5.5, ferv), max(desenho, 0.002))
            c.drawPath(pa, P(Color=col, Style=skia.Paint.kStroke_Style, StrokeWidth=larg, StrokeCap=skia.Paint.kRound_Cap,
                             StrokeJoin=skia.Paint.kRound_Join, PathEffect=pe))
    amarelo, branco = cor(255, 200, 40), cor(255, 255, 255)
    c0 = q.F.cab(0)
    dx, dy = c0[0] - _CAB_REF[0], c0[1] - _CAB_REF[1]

    def traco(pa, col, larg, t0, dev=3.5):
        p = eo((tl - t0) / 0.22)
        if p <= 0:
            return
        pe = tremido(skia.DiscretePathEffect.Make(12, dev, ferv + 7), p)
        c.drawPath(pa, P(Color=col, Style=skia.Paint.kStroke_Style, StrokeWidth=larg, StrokeCap=skia.Paint.kRound_Cap,
                         StrokeJoin=skia.Paint.kRound_Join, PathEffect=pe))

    st = skia.Path()
    for k in range(11):
        ang = -math.pi / 2 + k * math.pi / 5
        r = 74 if k % 2 == 0 else 32
        (st.moveTo if k == 0 else st.lineTo)(170 + r * math.cos(ang), 420 + r * math.sin(ang))
    traco(st, amarelo, 9, 0.10)
    for k, (x0, y0, x1, y1) in enumerate([(760, 650, 840, 570), (790, 730, 895, 700), (720, 600, 745, 505)]):
        pa = skia.Path()
        pa.moveTo(x0 + dx, y0 + dy)
        pa.quadTo((x0 + x1) / 2 + 12 + dx, (y0 + y1) / 2 - 10 + dy, x1 + dx, y1 + dy)
        traco(pa, branco, 9, 0.16 + 0.04 * k)
    es = skia.Path()
    for k in range(60):
        a = k * 0.32
        r = 6 + k * 1.15
        (es.moveTo if k == 0 else es.lineTo)(150 + r * math.cos(a), 880 + r * math.sin(a))
    traco(es, branco, 7, 0.22)
    for k, (x, y, r, col) in enumerate([(820, 1500, 34, cor(255, 120, 170)), (900, 1580, 26, cor(110, 190, 255)),
                                        (770, 1600, 20, amarelo)]):
        ci = skia.Path()
        ci.addCircle(x, y, r)
        traco(ci, col, 7, 0.26 + 0.05 * k, 2.5)
    su = skia.Path()
    su.moveTo(180, 1700)
    for k in range(1, 9):
        su.lineTo(180 + k * 70, 1700 + (14 if k % 2 else -14))
    traco(su, amarelo, 9, 0.30)
    c.restore()


# ══ 12 texto adesivo ═════════════════════════════════════════════════════
AD_T = 0.15            # quanto tempo ele cai antes de bater
AD_ROT = -6.0


def tranco(tl):
    """Tremor da imagem inteira na batida do adesivo."""
    d = tl - AD_T
    if d < 0:
        return 0.0, 0.0
    amp = 16 * math.exp(-d / 0.055)
    return amp * math.sin(d * 2 * math.pi * 17), 0.6 * amp * math.cos(d * 2 * math.pi * 13)


def adesivo(c, tl, ax, ay, s_txt, s_num, fim=1.0):
    f, fn = fonte(GX, 68), fonte(GB, 26)
    pad, gap = 36, 18
    wn = fn.measureText(s_num) if s_num else 0
    w = pad + wn + (gap if s_num else 0) + f.measureText(s_txt) + pad
    if w > W - 80:
        k = (W - 80 - 2 * pad - wn - gap) / max(1, f.measureText(s_txt))
        f = fonte(GX, 68 * k)
        w = pad + wn + (gap if s_num else 0) + f.measureText(s_txt) + pad
    h, r = 126, 30
    forma = skia.RRect.MakeRectXY(skia.Rect(-w / 2, -h / 2, w / 2, h / 2), r, r)

    def corpo(cc, alfa=1.0):
        labio = skia.RRect.MakeRectXY(skia.Rect(-w / 2, -h / 2 + 10, w / 2, h / 2 + 10), r, r)
        cc.drawRRect(labio, P(Color=cor(186, 112, 0, 255 * alfa)))
        g = skia.GradientShader.MakeLinear([skia.Point(0, -h / 2), skia.Point(0, h / 2)],
                                           [cor(255, 236, 132, 255 * alfa), cor(255, 206, 30, 255 * alfa), cor(242, 170, 0, 255 * alfa)],
                                           [0.0, 0.48, 1.0])
        cc.drawRRect(forma, P(Shader=g))
        hl = skia.RRect.MakeRectXY(skia.Rect(-w / 2 + 12, -h / 2 + 7, w / 2 - 12, -h / 2 + 34), 15, 15)
        cc.drawRRect(hl, P(Color=cor(255, 255, 255, 80 * alfa)))
        cc.save()
        cc.clipRRect(forma, True)
        cc.drawRRect(skia.RRect.MakeRectXY(skia.Rect(-w / 2 + 1.5, -h / 2 + 1.5, w / 2 - 1.5, h / 2 + 30), r, r),
                     P(Color=cor(255, 255, 255, 150 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=2.5))
        ib = P(Color=cor(170, 96, 0, 90 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=6)
        ib.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 4))
        cc.drawRRect(skia.RRect.MakeRectXY(skia.Rect(-w / 2 - 2, -h / 2 - 30, w / 2 + 2, h / 2 + 1), r, r), ib)
        cc.restore()
        if s_num:
            texto(cc, s_num, -w / 2 + pad, 11, fn, cor(120, 80, 0, 230 * alfa))
        x = -w / 2 + pad + wn + (gap if s_num else 0)
        texto(cc, s_txt, x, 29, f, cor(255, 246, 200, 120 * alfa))
        texto(cc, s_txt, x, 27, f, cor(16, 14, 10, 255 * alfa))

    def no_ar(p):
        """Queda: entra pelo alto a direita, grande (perto da camera), ja em movimento e acelerando."""
        d = 1400 * (1 - p) * (1 + 0.6 * p)
        return (ax + 520 * (1 - p), ay - d, 1.5 - 0.5 * p, 5.0 * (1 - p) + AD_ROT * 0.3 * p)

    if tl < AD_T:
        p = tl / AD_T
        sh = P(Color=cor(0, 0, 0, 90 * p * p))
        sh.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 34 - 16 * p))
        c.save()
        c.translate(ax, ay + 26)
        c.rotate(AD_ROT)
        c.drawRRect(forma, sh)
        c.restore()
        n = 30
        dp = (1.0 / 30) / AD_T * 0.6
        c.saveLayer(None, None)
        for k in range(n):
            x, y, e, rt = no_ar(p - dp * k / (n - 1))
            soma = skia.Paint(Alphaf=1.0 / n)
            soma.setBlendMode(skia.BlendMode.kPlus)
            soma.setImageFilter(skia.ImageFilters.Blur(1.0, 4.0))
            c.saveLayer(None, soma)
            c.translate(x, y)
            c.rotate(rt)
            c.scale(e, e)
            corpo(c)
            c.restore()
        c.restore()
        return
    camada(c, fim)
    q_ = (tl - AD_T) / 0.24
    amass = math.sin(math.pi * lim(q_ / 0.5)) * (1 - lim(q_))
    sx, sy = 1 + 0.09 * amass, 1 - 0.14 * amass
    ef = 0.9 + 0.1 * fim
    rot = AD_ROT * 0.3 + (AD_ROT * 0.7) * volta(q_, 2.8)
    for (dyy, bl, a) in [(9, 4, 160), (24, 20, 100)]:
        sh = P(Color=cor(0, 0, 0, a))
        sh.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, bl))
        c.save()
        c.translate(ax, ay + dyy)
        c.rotate(rot)
        c.scale(sx * ef, sy * ef)
        c.drawRRect(forma, sh)
        c.restore()
    if q_ < 0.7:
        k = eo(q_ / 0.7)
        c.save()
        c.translate(ax, ay)
        c.rotate(rot)
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(-w / 2 - 50 * k, -h / 2 - 34 * k, w / 2 + 50 * k, h / 2 + 34 * k), r + 30 * k, r + 30 * k),
                    P(Color=cor(255, 240, 190, 150 * (1 - k)), Style=skia.Paint.kStroke_Style, StrokeWidth=6 * (1 - k) + 1))
        c.restore()
    c.save()
    c.translate(ax, ay)
    c.rotate(rot)
    c.scale(sx * ef, sy * ef)
    c.skew(-0.05, 0)
    corpo(c)
    rr_ = (tl - AD_T - 0.2) / 0.42
    if 0 < rr_ < 1:
        c.save()
        c.clipRRect(forma, True)
        xx = -w / 2 - 140 + (w + 280) * eio(rr_)
        g = skia.GradientShader.MakeLinear([skia.Point(xx - 70, 0), skia.Point(xx + 70, 0)],
                                           [cor(255, 255, 255, 0), cor(255, 255, 255, 170), cor(255, 255, 255, 0)])
        c.save()
        c.skew(-0.5, 0)
        c.drawRect(skia.Rect(-w, -h, w, h), P(Shader=g))
        c.restore()
        c.restore()
    c.restore()
    c.restore()


def ef_adesivo(q):
    c, tl = q.c, q.tl
    tx_, ty_ = tranco(tl)
    k = 1 + 0.035 * lim(abs(tx_) / 4)
    c.save()
    c.translate(W / 2 + tx_, H / 2 + ty_)
    c.scale(k, k)
    c.translate(-W / 2, -H / 2)
    quadro_img(c, img_np(q.fr))
    c.restore()
    d = q.F.deslocamento(0.74)
    dd = d[min(len(d) - 1, q.f)] - d[0]
    ax = float(q.tx.get("x") or 0.40) * W + dd[0] + tx_
    ay = float(q.tx.get("y") or 0.845) * H + dd[1] + ty_
    adesivo(c, tl, ax, ay, str(q.tx.get("texto") or "").strip(), str(q.tx.get("selo") or "").strip(), saida(q))


# ══ 13 antes e depois ════════════════════════════════════════════════════
def lavado(fr):
    f = fr.astype(np.float32)
    lum = (f * np.array([0.299, 0.587, 0.114], np.float32)).sum(-1, keepdims=True)
    f = lum + (f - lum) * 0.22
    f = f * 0.74 + 0.15 * 255
    f += np.array([3, 3, 1], np.float32)
    return np.clip(f, 0, 255)


def linha_ad(tl):
    return W + 60 - (W + 120) * eio((tl - 0.30) / 0.42)


def pilula(c, x, y, rot, ponto, alfa, alinhar="e"):
    f = fonte(GS, 42)
    tw = f.measureText(rot)
    w, h = 30 + 18 + 16 + tw + 34, 82
    if alinhar == "d":
        x -= w
    r = skia.RRect.MakeRectXY(skia.Rect(x, y - h / 2, x + w, y + h / 2), h / 2, h / 2)
    c.drawRRect(r, P(Color=cor(16, 18, 20, 170 * alfa)))
    c.drawRRect(r, P(Color=cor(255, 255, 255, 34 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=1.5))
    c.drawCircle(x + 39, y, 9, P(Color=(ponto & 0x00FFFFFF) | (int(255 * alfa) << 24)))
    texto(c, rot, x + 64, y + 15, f, cor(255, 255, 255, 255 * alfa))


def ef_antes_depois(q):
    c, tl, fr = q.c, q.tl, q.fr
    xl = linha_ad(tl)
    if xl >= W:
        out = lavado(fr).astype(np.uint8)
    elif xl <= 0:
        out = fr
    else:
        xs = np.arange(q.w, dtype=np.float32) / q.S
        m = np.clip((xs - xl) / 3 + 0.5, 0, 1)[None, :, None]
        out = (lavado(fr) * (1 - m) + fr.astype(np.float32) * m).astype(np.uint8)
    quadro_img(c, img_np(out))
    if -60 < xl < W + 60:
        for larg, a, borr in [(70, 70, 26), (16, 150, 7), (3.5, 255, 0)]:
            g = skia.GradientShader.MakeLinear([skia.Point(0, 0), skia.Point(0, H)],
                                               [cor(255, 255, 255, 0), cor(255, 250, 235, a), cor(255, 250, 235, a), cor(255, 255, 255, 0)],
                                               [0.0, 0.35, 0.7, 1.0])
            p = P(Shader=g)
            if borr:
                p.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, borr))
            c.drawRect(skia.Rect(xl - larg / 2, 0, xl + larg / 2, H), p)
    yp = 0.27 * H
    a_in = eo((tl - 0.03) / 0.18)
    sai = eio((tl - 0.66) / 0.2)
    antes = str(q.tx.get("antes") or "").strip()
    depois = str(q.tx.get("depois") or "").strip()
    if a_in > 0 and sai < 1 and antes:
        pilula(c, 44 - 40 * (1 - a_in) - 300 * sai, yp, antes, cor(255, 255, 255), a_in * (1 - sai))
    a_d = eo((tl - 0.40) / 0.18) * saida(q)
    if a_d > 0 and depois:
        pilula(c, W - 44 + 40 * (1 - a_d), yp, depois, cor(255, 200, 61), a_d, "d")


# ══ 14 recuo que revela ══════════════════════════════════════════════════
def ef_recuo(q):
    c, tl, dur = q.c, q.tl, q.dur
    # ida e volta encolhem com o item: num recuo de 0,85 s os tempos fixos
    # (0,36 + 0,35) deixavam a tela parada so 0,08 s e quase tudo borrado
    t_ida = min(0.36, 0.26 * dur)
    t_volta = min(0.35, 0.24 * dur)
    volta_ = 1 - eio((tl - (dur - t_volta)) / t_volta)
    rec = eio((tl - 0.04) / t_ida) * volta_
    s = 1 - 0.47 * rec
    vx, vy = W / 2, 0.345 * H * rec + H / 2 * (1 - rec)
    # borrao de movimento so enquanto a imagem anda (na ida e na volta)
    borr = 12 * math.sin(math.pi * lim((tl - 0.04) / t_ida)) + 12 * math.sin(math.pi * lim((tl - (dur - t_volta)) / t_volta))
    c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(11, 13, 17)))
    a = lim((tl - 0.12) / 0.2) * volta_
    titulo = str(q.tx.get("titulo") or "").strip()
    if a > 0 and titulo:
        texto(c, titulo, W - 50, 100, fonte(GS, 28), cor(255, 255, 255, 160 * a), "d")
    vw, vh = W * s, H * s
    rr = skia.RRect.MakeRectXY(skia.Rect(vx - vw / 2, vy - vh / 2, vx + vw / 2, vy + vh / 2), 22 * rec, 22 * rec)
    c.save()
    c.clipRRect(rr, True)
    camada(c, 1, borr, borr)
    c.save()
    c.translate(vx - vw / 2, vy - vh / 2)
    c.scale(s, s)
    quadro_img(c, img_np(q.fr))
    c.restore()
    c.restore()
    c.restore()
    if a <= 0:
        return

    def entra(t0):
        return eo((tl - t0) / 0.22) * volta_

    e1 = entra(0.22)
    chk = linhas(q.tx.get("checklist"))
    if chk:
        x = -300 * (1 - e1) + 26
        hh = 100 + 66 * len(chk[:4])
        vidro(c, x, 700, 250, hh, 22, e1)
        texto(c, "checklist", x + 22, 744, fonte(GS, 22), cor(255, 255, 255, 140 * e1))
        for j, it in enumerate(chk[:4]):
            ok = j == 0 or (j == 1 and tl > 0.6)
            yy = 800 + j * 66
            c.drawCircle(x + 38, yy - 8, 15, P(Color=cor(255, 196, 26, 255 * e1) if ok else cor(255, 255, 255, 50 * e1)))
            if ok:
                ck = skia.Path()
                ck.moveTo(x + 30, yy - 8)
                ck.lineTo(x + 36, yy - 1)
                ck.lineTo(x + 47, yy - 15)
                c.drawPath(ck, P(Color=cor(20, 20, 20, 255 * e1), Style=skia.Paint.kStroke_Style, StrokeWidth=3.5, StrokeCap=skia.Paint.kRound_Cap))
            fi = fonte(GB, 24)
            if fi.measureText(it) > 166:
                fi = fonte(GB, 24 * 166 / fi.measureText(it))
            texto(c, it, x + 66, yy, fi, cor(255, 255, 255, (230 if ok else 120) * e1))
    e2 = entra(0.28)
    efs = linhas(q.tx.get("lista"))
    if efs:
        x = W - 26 - 250 + 300 * (1 - e2)
        vidro(c, x, 640, 250, 100 + 52 * len(efs[:7]), 22, e2)
        texto(c, str(q.tx.get("lista_titulo") or "efeitos"), x + 22, 684, fonte(GS, 22), cor(255, 255, 255, 140 * e2))
        for j, ln in enumerate(efs[:7]):
            nome, dest = marcado(ln)
            yy = 734 + j * 52
            fi = fonte(GB if dest else GS, 22)
            if fi.measureText(nome) > 206:
                fi = fonte(GB if dest else GS, 22 * 206 / fi.measureText(nome))
            if dest:
                c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(x + 12, yy - 32, x + 238, yy + 12), 10, 10), P(Color=cor(255, 196, 26, 255 * e2)))
                texto(c, nome, x + 22, yy, fi, cor(20, 20, 20, 255 * e2))
            else:
                texto(c, nome, x + 22, yy, fi, cor(255, 255, 255, 170 * e2))
    e3 = entra(0.32)
    y0 = 1230 + 400 * (1 - e3)
    c.drawRect(skia.Rect(0, y0, W, H), P(Color=cor(16, 19, 24, 255 * e3)))
    tot = q.F.total or 60
    passo = max(1, int(round(tot / 8)))
    for j in range(9):
        x = 30 + j * 120
        sg = j * passo
        texto(c, "%02d:%02d" % divmod(sg, 60), x, y0 + 40, fonte(GS, 20), cor(255, 255, 255, 110 * e3))
        c.drawLine(x, y0 + 50, x, y0 + 62, P(Color=cor(255, 255, 255, 80 * e3), StrokeWidth=2))
    for j, th in enumerate(q.F.fotos(11, 92, 160, tempos_fotos(q))):
        x = 30 + j * 96
        rr2 = skia.RRect.MakeRectXY(skia.Rect(x, y0 + 80, x + 92, y0 + 240), 8, 8)
        c.save()
        c.clipRRect(rr2, True)
        cobrir(c, th, (x, y0 + 80, x + 92, y0 + 240), e3)
        c.restore()
    cores = [(255, 196, 26), (120, 140, 255), (46, 196, 182), (255, 122, 89), (230, 90, 160)]
    xx = 30
    for j in range(9):
        wj = 70 + (j * 37) % 90
        c.drawRRect(skia.RRect.MakeRectXY(skia.Rect(xx, y0 + 260, xx + wj, y0 + 306), 10, 10), P(Color=cor(*cores[j % 5], 230 * e3)))
        xx += wj + 10
    onda = q.F.onda
    for j in range(len(onda)):
        x = 30 + j * (W - 60) / len(onda)
        a_ = onda[j] * 70 + 3
        c.drawLine(x, y0 + 380 - a_, x, y0 + 380 + a_, P(Color=cor(90, 210, 110, 220 * e3), StrokeWidth=2.6))
    xp = 30 + (W - 60) * lim(q.t_abs / tot)
    c.drawLine(xp, y0 + 20, xp, y0 + 470, P(Color=cor(255, 196, 26, 255 * e3), StrokeWidth=3))
    tri = skia.Path()
    tri.moveTo(xp - 12, y0 + 14)
    tri.lineTo(xp + 12, y0 + 14)
    tri.lineTo(xp, y0 + 30)
    tri.close()
    c.drawPath(tri, P(Color=cor(255, 196, 26, 255 * e3)))


# ══ 15 profundidade ══════════════════════════════════════════════════════
def _t_frente(q):
    return 0.62 if q.dur < 1.3 else q.dur - 1.35


def prof_atras(c, q, fim):
    s = str(q.tx.get("atras") or "").strip()
    if not s:
        return
    f = fonte(GX, 100 * 0.97 * W / max(1, fonte(GX, 100).measureText(s)))
    tl = q.tl
    ent = eo(tl / 0.25)
    t2 = _t_frente(q)
    foco = eio((tl - (t2 + 0.18)) / 0.25)
    if ent <= 0:
        return
    borr = 14 * (1 - ent) + 10 * foco
    esc = 1.12 - 0.12 * ent
    camada(c, ent * (1 - 0.25 * foco) * fim, borr, borr)
    c.save()
    c.translate(W / 2, float(q.tx.get("y_atras") or 0.47) * H)
    c.scale(esc, esc)
    texto(c, s, 0, 0, f, cor(255, 255, 255), "c")
    c.restore()
    c.restore()


def prof_frente(c, q, fim):
    s = str(q.tx.get("frente") or "").strip()
    p = (q.tl - _t_frente(q)) / 0.26
    if p <= 0 or not s:
        return
    e = eo(p)
    vel = 3 * (1 - lim(p)) ** 2
    f = fonte(GX, 124)
    if f.measureText(s) > W - 60:
        f = fonte(GX, 124 * (W - 60) / f.measureText(s))
    x, y = W / 2 + 760 * (1 - e), 0.86 * H
    sh = P(Color=cor(0, 0, 0, 120))
    sh.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, 14))
    camada(c, fim, 34 * vel, 0)
    w = f.measureText(s)
    c.drawString(s, x - w / 2 + 4, y + 10, f, sh)
    texto(c, s, x, y, f, cor(255, 196, 26), "c")
    c.restore()


def ef_profundidade(q):
    fim = saida(q)
    fr = por_tras(q, q.fr, q.mt, lambda cc: prof_atras(cc, q, fim))
    quadro_img(q.c, img_np(fr))
    prof_frente(q.c, q, fim)


# ══ 16 balao de comentario ═══════════════════════════════════════════════
def cartao(c, x, y, w, nome, quando, msg, grad, tl, curtidas, curtiu_em=None, avatar=72):
    p = tl / 0.30
    if p <= 0:
        return 0
    fn, fq, fm, fr_ = fonte(GB, 31), fonte(GS, 27), fonte(MM, 35), fonte(MSB, 25)
    tx = x + 36 + avatar + 22
    lns = quebrar(msg, fm, w - (tx - x) - 92)
    h = 36 + 36 + 14 + 46 * len(lns) + 50 + 22
    esc = 0.55 + 0.45 * volta(p, 1.9)
    alfa = lim(p / 0.4)
    bx, by = x + w * 0.42, y + h + 20
    c.save()
    c.translate(bx, by)
    c.scale(esc, esc)
    c.translate(-bx, -by)
    rr = skia.RRect.MakeRectXY(skia.Rect(x, y, x + w, y + h), 30, 30)
    sombra(c, rr, 12, 22, 105 * alfa)
    branco = P(Color=cor(255, 255, 255, 255 * alfa))
    c.drawRRect(rr, branco)
    bico = skia.Path()
    bico.moveTo(bx - 24, y + h - 2)
    bico.lineTo(bx + 18, y + h - 2)
    bico.lineTo(bx - 10, by)
    bico.close()
    c.drawPath(bico, branco)
    ax, ay = x + 36 + avatar / 2, y + 36 + avatar / 2
    g = skia.GradientShader.MakeLinear([skia.Point(ax - avatar / 2, ay - avatar / 2), skia.Point(ax + avatar / 2, ay + avatar / 2)],
                                       [cor(*grad[0], 255 * alfa), cor(*grad[1], 255 * alfa)])
    c.drawCircle(ax, ay, avatar / 2, P(Shader=g))
    texto(c, (nome[:1] or "•").upper(), ax, ay + avatar * 0.17, fonte(GB, avatar * 0.46), cor(255, 255, 255, 255 * alfa), "c")
    wn = texto(c, nome, tx, y + 64, fn, cor(17, 17, 17, 255 * alfa))
    if quando:
        texto(c, "  " + quando, tx + wn, y + 64, fq, cor(142, 142, 142, 255 * alfa))
    yy = y + 118
    for ln in lns:
        texto(c, ln, tx, yy, fm, cor(26, 26, 26, 255 * alfa))
        yy += 46
    texto(c, "Responder", tx, yy + 14, fr_, cor(142, 142, 142, 255 * alfa))
    hx, hy = x + w - 54, y + 70
    pulso, cheio = 1.0, False
    if curtiu_em is not None and tl >= curtiu_em:
        qq = (tl - curtiu_em) / 0.32
        pulso = 1 + 0.45 * math.sin(math.pi * lim(qq)) * (1 - lim(qq) * 0.3)
        cheio = True
        if qq < 1:
            for k in range(8):
                ang = k * math.pi / 4
                r0, r1 = 24 + 30 * eo(qq), 30 + 40 * eo(qq)
                c.drawLine(hx + r0 * math.cos(ang), hy + r0 * math.sin(ang), hx + r1 * math.cos(ang), hy + r1 * math.sin(ang),
                           P(Color=cor(255, 48, 64, 255 * (1 - qq) * alfa), StrokeWidth=4, StrokeCap=skia.Paint.kRound_Cap))
    co = coracao(hx, hy, 15 * pulso)
    if cheio:
        c.drawPath(co, P(Color=cor(255, 48, 64, 255 * alfa)))
    else:
        c.drawPath(co, P(Color=cor(120, 120, 120, 255 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=3))
    texto(c, str(curtidas + (1 if cheio else 0)), hx, hy + 52, fonte(GS, 25), cor(142, 142, 142, 255 * alfa), "c")
    c.restore()
    return h


def _comentario(s):
    ls = linhas(s)
    if not ls:
        return None
    if len(ls) == 1:
        return "", "", ls[0]
    if len(ls) == 2:
        return ls[0], "", ls[1]
    return ls[0], ls[1], " ".join(ls[2:])


def ef_balao(q):
    c, tl = q.c, q.tl
    fim = saida(q)
    if fim <= 0:
        return
    camada(c, fim)
    y0 = float(q.tx.get("y") or 170)
    c1 = _comentario(q.tx.get("comentario1"))
    h1 = 0
    if c1:
        h1 = cartao(c, 64, y0, W - 128, c1[0], c1[1], c1[2], ((46, 196, 182), (255, 200, 61)), tl - 0.04, 12, curtiu_em=0.55)
    c2 = _comentario(q.tx.get("comentario2"))
    if c2 and (h1 or not c1):
        cartao(c, 170, y0 + (h1 + 52 if h1 else 0), W - 234, c2[0], c2[1], c2[2], ((255, 122, 89), (255, 61, 113)),
               tl - 0.80, 3, avatar=60)
    c.restore()
