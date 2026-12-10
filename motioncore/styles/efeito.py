"""
efeito.py — o estilo que desenha EFEITOS de video (zoom digital, tela verde,
texto adesivo, recorte de papel...) em vez de um titulo.

O item fica na timeline como qualquer titulo (`style: "efeito"`), com o tipo e
os textos em `opcoes`. O desenho mora em motioncore/efeitos/. Sem `signature`:
o video muda a cada quadro, entao todo quadro e desenhado.
"""
from __future__ import annotations

import skia

from ..efeitos import Estado
from ._common import TitleCtx


def build(ctx: TitleCtx, registry, canvas_w: int, canvas_h: int):
    return Estado(ctx, canvas_w, canvas_h)


def draw(canvas: skia.Canvas, ctx: TitleCtx, registry, canvas_w: int, canvas_h: int, blocos=None):
    if blocos is None:
        blocos = Estado(ctx, canvas_w, canvas_h)
    blocos.desenhar(canvas, ctx.frame)
