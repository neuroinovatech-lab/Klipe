"""
efeitos — os efeitos de video que o estilo `efeito` desenha.

Um item `efeito` na timeline do Klipe e um titulo com `style: "efeito"` e
`opcoes = {"tipo": <id>, "textos": {campo: valor}}`. O preview e o render
injetam `opcoes._fonte` (video, mascara, segundo de inicio — ver
motioncore/efeito_fonte.py), e aqui cada quadro e desenhado a partir do
quadro de verdade do video.

O catalogo abaixo e a fonte da verdade dos campos de cada efeito. O painel do
editor (public/klipe-efeitos.js) repete os mesmos ids e padroes.
"""
from __future__ import annotations

import os
import threading
from collections import OrderedDict
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageFilter
import skia

from . import desenhos as D
from .comum import GS, GX, H, W, P, cor, fonte, texto
from .fonte import Fonte, Recorte, caminho


@dataclass
class Tipo:
    id: str
    num: str
    nome: str
    fn: object
    opaco: bool
    campos: list = field(default_factory=list)   # (id, padrao)


_MANCHETE = [
    ("recorte1", "CABEÇALHO\nTexto do\n*recorte*"),
    ("reel", "Título do vídeo\nsubtítulo"),
    ("recorte2", "CABEÇALHO\nsegundo\nrecorte"),
    ("comentario", "usuario\ncomentário aqui"),
    ("manchete", "CABEÇALHO / HOJE\nSua\n*manchete*"),
    ("fotos", ""),
]

TIPOS: dict[str, Tipo] = {t.id: t for t in [
    Tipo("manchetes", "01", "parede de manchetes", D.ef_manchetes, True, list(_MANCHETE)),
    Tipo("atravessa", "02", "zoom que atravessa", D.ef_atravessa, True, list(_MANCHETE)),
    Tipo("vertigem", "03", "vertigem", D.ef_vertigem, True, []),
    Tipo("tela_verde", "04", "tela verde", D.ef_tela_verde, True,
         [("fundo", ""), ("fundo_inicio", "0"), ("verde", "0")]),
    Tipo("celular", "05", "mockup de celular", D.ef_celular, False,
         [("selo", "AO VIVO"), ("publico", "1,2 mil"),
          ("comentarios", "ana: comentário 1\nbeto: comentário 2\ncarla: comentário 3\ndavi: comentário 4"),
          ("tela", ""), ("tela_inicio", "0")]),
    Tipo("zoom_digital", "06", "zoom digital", D.ef_zoom_digital, True, [("rotulo", "REC")]),
    Tipo("recorte_papel", "07", "recorte de papel", D.ef_recorte_papel, True, [("texto", "SUA\nPALAVRA")]),
    Tipo("interface", "08", "mundo de interface", D.ef_interface, False,
         [("chat", "balão de chat"), ("progresso", "título · subtítulo"),
          ("painel", "TÍTULO\nsubtítulo\n100 contando"), ("faixa", "FAIXA DE BAIXO"), ("fotos", "")]),
    Tipo("orbita", "09", "órbita", D.ef_orbita, True,
         [("cartoes", "cartão 1\ncartão 2\ncartão 3\ncartão 4"), ("fotos", "")]),
    Tipo("quebra_moldura", "10", "quebra de moldura", D.ef_quebra_moldura, True,
         [("usuario", "seu.perfil"), ("legenda", "Legenda do post.")]),
    Tipo("rabisco", "11", "rabisco tremido", D.ef_rabisco, False, []),
    Tipo("adesivo", "12", "texto adesivo", D.ef_adesivo, True, [("texto", "Seu texto"), ("selo", "SELO")]),
    Tipo("antes_depois", "13", "antes e depois", D.ef_antes_depois, True, [("antes", "antes"), ("depois", "depois")]),
    Tipo("recuo", "14", "recuo que revela", D.ef_recuo, True,
         [("titulo", "Klipe  ·  projeto"),
          ("checklist", "passo 1\npasso 2\npasso 3"),
          ("lista_titulo", "lista"),
          ("lista", "item 1\nitem 2\nitem 3\n*item em destaque*"), ("fotos", "")]),
    Tipo("profundidade", "15", "profundidade", D.ef_profundidade, True,
         [("atras", "palavra"), ("frente", "texto na frente")]),
    Tipo("balao", "16", "balão de comentário", D.ef_balao, False,
         [("comentario1", "usuario\n2 min\nComentário aqui."),
          ("comentario2", "outro.usuario\nagora\nSegundo comentário.")]),
]}


class Q:
    """O que um efeito recebe pra desenhar um quadro."""

    def __init__(self, est: "Estado", c, f: int):
        self.c, self.f = c, f
        self.F = est.F
        self.tx = est.tx
        self.cache = est.cache
        self.dur = est.dur
        self.fps = est.fps
        self.tl = f / est.fps
        self.t_abs = est.F.inicio + self.tl
        self.w, self.h, self.S = est.F.w, est.F.h, est.F.S
        self.borda = est.borda
        self._fr = self._mt = None

    @property
    def fr(self) -> np.ndarray:
        if self._fr is None:
            self._fr = self.F.quadro(self.f)
        return self._fr

    @property
    def mt(self) -> np.ndarray:
        if self._mt is None:
            m = self.F.matte(self.f)
            # `opcoes.recorte_borda` (px no espaco 1080): negativo encolhe o
            # recorte (fundo aparecendo na beirada), positivo alarga (come a pessoa)
            px = int(round(abs(self.borda) * self.S))
            if px >= 1:
                filtro = ImageFilter.MaxFilter if self.borda > 0 else ImageFilter.MinFilter
                m = np.asarray(Image.fromarray(m).filter(filtro(2 * px + 1)))
            self._mt = m
        return self._mt


# ── analise compartilhada ─────────────────────────────────────────────
# O preview pede o QUADRO parado e o CLIPE inteiro do mesmo item, cada um com
# o seu Estado; e trocar um texto cria outro Estado. Sem isto cada um refazia
# a analise do trecho (rastreio do adesivo, fundo limpo da vertigem: segundos
# cada) e o pedido do quadro estourava o tempo do proxy. A analise depende so
# do trecho do video, nao do texto: fica aqui, uma por trecho.
_FONTES: "OrderedDict[tuple, Fonte]" = OrderedDict()
_FONTES_MUTEX = threading.Lock()
_MAX_FONTES = 8


def _fonte(video, recortes, inicio: float, dur: float, fps: float, w: int, h: int, total):
    def marca(p):
        try:
            st = os.stat(p)
            return (str(p), st.st_size, int(st.st_mtime))
        except (OSError, TypeError):
            return None
    k = (marca(video), tuple(r.chave() for r in recortes), round(inicio, 3), round(dur, 3), round(fps, 3), w, h,
         round(float(total or 0), 3))
    with _FONTES_MUTEX:
        F = _FONTES.get(k)
        if F is None:
            F = Fonte(video, recortes, inicio, dur, fps, w, h, total)
            _FONTES[k] = F
            while len(_FONTES) > _MAX_FONTES:
                _FONTES.popitem(last=False)   # quem ainda usa segura a referencia
        else:
            _FONTES.move_to_end(k)
        return F


class Estado:
    """Um item `efeito` pronto pra desenhar: tipo, textos e a fonte do video."""

    def __init__(self, ctx, w: int, h: int):
        op = ctx.opcoes or {}
        self.tipo = TIPOS.get(str(op.get("tipo") or ""))
        tx = dict(op.get("textos") or {})
        self.tx = {k: tx.get(k, padrao) for k, padrao in (self.tipo.campos if self.tipo else [])}
        for k, v in tx.items():
            self.tx.setdefault(k, v)
        self.fps = float(ctx.fps or 30)
        self.dur = max(1, int(ctx.duration_frames)) / self.fps
        self.w, self.h = int(w), int(h)
        self.cache: dict = {}
        self.trava = threading.Lock()
        try:
            self.borda = max(-40.0, min(40.0, float(op.get("recorte_borda") or 0)))
        except (TypeError, ValueError):
            self.borda = 0.0
        fonte_ = op.get("_fonte") or {}
        video = caminho(fonte_.get("video"))
        self.F = None
        if video is not None:
            recs = []
            for m in fonte_.get("mascaras") or []:
                arq = caminho(m.get("src"))
                if arq is not None:
                    recs.append(Recorte(arq, m.get("desde") or 0.0, m.get("ate"), m.get("modo")))
            if not recs and caminho(fonte_.get("mascara")) is not None:      # formato antigo
                recs.append(Recorte(caminho(fonte_.get("mascara"))))
            self.F = _fonte(video, recs, float(fonte_.get("inicio") or 0.0),
                            self.dur, self.fps, self.w, self.h, fonte_.get("total"))

    def _aviso(self, c, msg):
        c.drawRect(skia.Rect(0, 0, W, H), P(Color=cor(12, 14, 18, 235)))
        nome = f"{self.tipo.num} · {self.tipo.nome}" if self.tipo else "efeito"
        texto(c, nome, W / 2, H * 0.47, fonte(GX, 64), cor(255, 196, 26), "c")
        texto(c, msg, W / 2, H * 0.47 + 70, fonte(GS, 34), cor(255, 255, 255, 200), "c")

    def desenhar(self, canvas, frame: float):
        f = max(0, int(round(frame)))
        # a trava e a da FONTE: os leitores de video dela sao sequenciais e
        # podem estar sendo usados por outro Estado (quadro x clipe) agora
        with (self.F.trava if self.F is not None else self.trava):
            canvas.save()
            canvas.scale(self.w / W, self.h / H)
            try:
                if self.tipo is None:
                    self._aviso(canvas, "tipo de efeito desconhecido")
                elif self.F is None:
                    self._aviso(canvas, "sem vídeo do projeto")
                else:
                    self.tipo.fn(Q(self, canvas, f))
            finally:
                canvas.restore()


def catalogo() -> list[dict]:
    """O catalogo em formato simples (pra quem quiser montar UI a partir dele)."""
    return [{"id": t.id, "num": t.num, "nome": t.nome, "opaco": t.opaco,
             "campos": [{"id": k, "padrao": v} for k, v in t.campos]} for t in TIPOS.values()]
