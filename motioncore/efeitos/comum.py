"""
comum.py — primitivas de desenho dos efeitos.

Tudo aqui trabalha num espaco LOGICO de 1080x1920: quem chama ja escalou o
canvas pro tamanho de verdade (meia resolucao no preview, cheia no render).
Imagens de quadro de video vem no tamanho de verdade e sao desenhadas no
retangulo logico inteiro com `quadro_img`.
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import skia

W, H = 1080.0, 1920.0
RAIZ = Path(__file__).resolve().parent.parent.parent
PUBLICO = RAIZ / "public"
FONTES = PUBLICO / "fonts"

_tf: dict[str, skia.Typeface] = {}
_fc: dict[tuple, skia.Font] = {}


def tf(nome: str) -> skia.Typeface:
    if nome not in _tf:
        t = skia.Typeface.MakeFromFile(str(FONTES / nome))
        _tf[nome] = t or skia.Typeface.MakeDefault()
    return _tf[nome]


GX = "Gilroy-ExtraBold.ttf"
GB = "Gilroy-Bold.ttf"
GS = "Gilroy-SemiBold.ttf"
MM = "Montserrat-Medium.ttf"
MSB = "Montserrat-SemiBold.ttf"
PF = "playfair-display.bold.ttf"
PFI = "playfair-display.bold-italic.ttf"
BEB = "BebasNeue-Regular.otf"
GOB = "Gotham-Black.otf"
COR = "CormorantGaramond-Bold.ttf"


def fonte(nome: str, tam: float) -> skia.Font:
    k = (nome, round(tam, 1))
    if k not in _fc:
        f = skia.Font(tf(nome), tam)
        f.setEdging(skia.Font.Edging.kAntiAlias)
        f.setSubpixel(True)
        _fc[k] = f
    return _fc[k]


def cor(r, g, b, a=255):
    return skia.ColorSetARGB(int(max(0, min(255, a))), int(r), int(g), int(b))


def lim(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def eo(x):
    x = lim(x)
    return 1 - (1 - x) ** 3


def ei(x):
    x = lim(x)
    return x ** 3


def eio(x):
    x = lim(x)
    return x * x * (3 - 2 * x)


def volta(x, s=1.8):
    x = lim(x) - 1
    return 1 + x * x * ((s + 1) * x + s)


def P(**kw) -> skia.Paint:
    p = skia.Paint(AntiAlias=True)
    for k, v in kw.items():
        getattr(p, "set" + k)(v)
    return p


def texto(c, s, x, y, f, col, alinhar="e", paint=None):
    w = f.measureText(s)
    if alinhar == "c":
        x -= w / 2
    elif alinhar == "d":
        x -= w
    c.drawString(s, x, y, f, paint or P(Color=col))
    return w


def camada(c, alfa=1.0, bx=0.0, by=0.0):
    p = skia.Paint(Alphaf=lim(alfa))
    if bx > 0.05 or by > 0.05:
        p.setImageFilter(skia.ImageFilters.Blur(max(bx, 0.0), max(by, 0.0)))
    c.saveLayer(None, p)


def sombra(c, rr, dy=10, blur=18, a=120, dx=0):
    sh = P(Color=cor(0, 0, 0, a))
    sh.setMaskFilter(skia.MaskFilter.MakeBlur(skia.kNormal_BlurStyle, blur))
    c.save()
    c.translate(dx, dy)
    if isinstance(rr, skia.RRect):
        c.drawRRect(rr, sh)
    else:
        c.drawPath(rr, sh)
    c.restore()


def img_np(a: np.ndarray) -> skia.Image:
    if a.ndim == 3 and a.shape[2] == 3:
        a = np.concatenate([a, np.full(a.shape[:2] + (1,), 255, np.uint8)], 2)
    return skia.Image.fromarray(np.ascontiguousarray(a), colorType=skia.kRGBA_8888_ColorType)


def img_pm(a: np.ndarray) -> skia.Image:
    return skia.Image.fromarray(np.ascontiguousarray(a), colorType=skia.kRGBA_8888_ColorType,
                                alphaType=skia.kPremul_AlphaType)


LINEAR = skia.SamplingOptions(skia.FilterMode.kLinear)


def quadro_img(c, img, alfa=1.0):
    """Um quadro do video (no tamanho de verdade) cobrindo o quadro logico inteiro."""
    c.drawImageRect(img, skia.Rect(0, 0, W, H), LINEAR, skia.Paint(Alphaf=alfa))


def cobrir(c, img, rect, alfa=1.0):
    """Desenha a imagem cobrindo o retangulo (corta o excesso)."""
    x0, y0, x1, y1 = rect
    iw, ih = img.width(), img.height()
    esc = max((x1 - x0) / iw, (y1 - y0) / ih)
    sw, sh = (x1 - x0) / esc, (y1 - y0) / esc
    src = skia.Rect.MakeXYWH((iw - sw) / 2, (ih - sh) / 2, sw, sh)
    c.drawImageRect(img, src, skia.Rect(x0, y0, x1, y1), LINEAR, skia.Paint(Alphaf=alfa))


def quad(c, img_w, img_h, pts):
    """Perspectiva: o retangulo (0,0,w,h) vai para os 4 pontos."""
    m = skia.Matrix()
    m.setPolyToPoly([skia.Point(0, 0), skia.Point(img_w, 0), skia.Point(img_w, img_h), skia.Point(0, img_h)],
                    [skia.Point(*p) for p in pts])
    c.concat(m)


def tilt(c, cx, cy, ang_y, ang_x=0.0, f=1400):
    """Inclina o que vier depois em 3D em torno de (cx, cy)."""
    m = skia.Matrix()
    s = 300
    pts = []
    for (u, v) in [(-s, -s), (s, -s), (s, s), (-s, s)]:
        X = u * math.cos(ang_y)
        Z = u * math.sin(ang_y)
        Y = v * math.cos(ang_x)
        Z2 = Z - v * math.sin(ang_x)
        k = f / (f - Z2)
        pts.append(skia.Point(cx + X * k, cy + Y * k))
    m.setPolyToPoly([skia.Point(cx - s, cy - s), skia.Point(cx + s, cy - s), skia.Point(cx + s, cy + s),
                     skia.Point(cx - s, cy + s)], pts)
    c.concat(m)


def vidro(c, x, y, w, h, r=24, alfa=1.0):
    rr = skia.RRect.MakeRectXY(skia.Rect(x, y, x + w, y + h), r, r)
    sombra(c, rr, 16, 24, 150 * alfa)
    c.drawRRect(rr, P(Color=cor(18, 20, 24, 215 * alfa)))
    c.drawRRect(rr, P(Color=cor(255, 255, 255, 30 * alfa), Style=skia.Paint.kStroke_Style, StrokeWidth=1.5))
    return rr


def quebrar(s, f, larg):
    linhas, atual = [], ""
    for p in s.split():
        tenta = (atual + " " + p).strip()
        if f.measureText(tenta) <= larg or not atual:
            atual = tenta
        else:
            linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return linhas


def linhas(s: str | None) -> list[str]:
    """Texto de um campo em linhas, sem as vazias das pontas."""
    return [ln.strip() for ln in str(s or "").replace("\r", "").split("\n") if ln.strip()]


def marcado(ln: str) -> tuple[str, bool]:
    """`*palavra*` = destaque (a mesma convencao do cameraFollow)."""
    s = ln.strip()
    if len(s) >= 2 and s.startswith("*") and s.endswith("*"):
        return s[1:-1].strip(), True
    return s.replace("*", ""), False


def coracao(x, y, s):
    co = skia.Path()
    co.moveTo(x, y + s * 1.05)
    co.cubicTo(x - s * 2.1, y - s * 0.2, x - s * 1.0, y - s * 1.6, x, y - s * 0.55)
    co.cubicTo(x + s * 1.0, y - s * 1.6, x + s * 2.1, y - s * 0.2, x, y + s * 1.05)
    co.close()
    return co


def impar(n: float) -> int:
    """Tamanho de filtro de vizinhanca (PIL exige impar >= 1)."""
    k = max(1, int(round(n)))
    return k if k % 2 else k + 1
