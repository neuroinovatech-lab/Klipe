"""
caption_duas_vozes.py — a legenda em duas vozes.

Uma linha branca e seca que acompanha a fala palavra a palavra, e embaixo, em
serifa itálica na cor de destaque e com brilho, o fim do pedaço: a parte que
fica na cabeça. Numa legenda marcada com `enfase`, a palavra de baixo vira a
PALAVRA DE IMPACTO, a mesma serifa em tamanho gigante, por baixo da linha de
cima.

Os números foram medidos na legenda queimada do reel de referência (1080x1920),
comparando pixel a pixel o desenho daqui com o quadro do vídeo (a linha de cima
bate na largura e na altura; a de baixo e o impacto, a 3-5 px). São os da
ficha `motioncore/cena/estilos/serifa-laranja.md`, menos o impacto: a ficha dá
235-262 px e o quadro medido dá 232.

    linha de cima    Gilroy 800, 59,5 px, espaçamento 2,3, pé em 1254 (65,3%)
    linha de baixo   PlayfairDisplay 700 itálico, 92,6 px, pé 64 px abaixo
    impacto          a mesma serifa a 232 px, pé 142 px abaixo

O desenho não cabe no flex do CaptionRenderer (duas fontes, duas linhas fixas,
letra por letra), então mora aqui e o CaptionRenderer só delega. Preview e
render passam pelo mesmo CaptionRenderer, então saem iguais.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

import skia

from .caption_presets import VAZIAS, _limpa
from .text import Shadow, TextBlock, css_color

NOME = "duas-vozes"

# ── medidas (a 100% do tamanho, num quadro de 1080 de largura) ────────────
PE_CIMA = 1254 / 1920       # pé da linha de cima, fração da altura
DESCE_BAIXO = 64.0          # pé da linha de baixo, abaixo do pé da de cima
DESCE_IMPACTO = 142.0
TAM_CIMA, TAM_BAIXO, TAM_IMPACTO = 59.5, 92.6, 232.0
ESP_CIMA, ESP_BAIXO, ESP_IMPACTO = 2.3, -0.9, -0.6
LARGURA_UTIL = 0.90         # nenhuma linha passa disto; a que passa encolhe
# A palavra de impacto do reel ("existe") ocupa ~52% da largura. Uma palavra
# longa no tamanho cheio passaria de 90% e viraria parede de letra: ela
# encolhe até caber em 2/3.
LARGURA_IMPACTO = 0.66

FONTE_CIMA = "'Gilroy', 'Montserrat', sans-serif"
FONTE_SERIFA = "'PlayfairDisplay', Georgia, serif"

# ── pedaços ───────────────────────────────────────────────────────────────
MAX_PALAVRAS = 5            # 1 a 3 em cima e 1 a 2 embaixo
MAX_BLOCO_S = 2.3

# ── entradas (nada sai animado: o bloco acaba e o próximo entra) ─────────
SOBE_LETRA, DUR_LETRA, PASSO_LETRA = 22.0, 0.10, 0.012
SOBE_BAIXO, DUR_BAIXO = 12.0, 0.30
DUR_IMPACTO = 0.13

_FIM = re.compile(r"[.!?…]$")
_PAUSA = re.compile(r"[,;:]$")


def out_cubic(p: float) -> float:
    p = min(1.0, max(0.0, p))
    return 1 - (1 - p) ** 3


def _mostrada(w: str) -> str:
    """O reel não mostra vírgula nem ponto; pergunta e exclamação ficam."""
    return re.sub(r"[,.;:…]+$", "", w) or w


def _vazia(w: str) -> bool:
    c = _limpa(w)
    return not c or c in VAZIAS


def _com_alfa(cor: str, a: float) -> str:
    v = css_color(cor)
    return f"rgba({(v >> 16) & 255},{(v >> 8) & 255},{v & 255},{a:g})"


# ── da legenda aos blocos (puro: os testes usam sem skia de verdade) ─────
def palavras_da_legenda(c: dict) -> list[tuple[str, float, float]]:
    """
    (texto, início, fim) de cada palavra da legenda.

    Usa os tempos de `words` quando eles batem com o texto. Se a legenda foi
    editada depois da transcrição, os tempos não valem mais: aí a duração é
    repartida pelo tamanho das palavras.
    """
    ini, fim = float(c["startSec"]), float(c["endSec"])
    toks = [w for w in (c.get("text") or "").split() if w]
    ws = c.get("words") or []
    if ws and len(ws) == len(toks) and all(
            _limpa(str(w.get("text", ""))) == _limpa(t) for w, t in zip(ws, toks)):
        out, ant = [], ini
        for w, t in zip(ws, toks):
            a = min(max(float(w.get("start", ant)), ant), fim)
            b = min(max(float(w.get("end", a)), a), fim)
            out.append((t, a, b))
            ant = a
        return out
    pesos = [len(_limpa(t)) + 1 for t in toks]
    total = float(sum(pesos)) or 1.0
    out, a = [], ini
    for t, p in zip(toks, pesos):
        b = a + (fim - ini) * p / total
        out.append((t, a, b))
        a = b
    return out


def indice_impacto(txts: list[str]) -> int:
    """A palavra de impacto: a última que não é palavra-vazia."""
    for i in range(len(txts) - 1, -1, -1):
        if not _vazia(txts[i]):
            return i
    return len(txts) - 1


def blocos_da_legenda(palavras: list[tuple[str, float, float]],
                      impacto: bool = False) -> list[list[int]]:
    """
    Índices das palavras de cada bloco: até 5 palavras e 2,3 s, fechando em
    pontuação. Na legenda com impacto, o bloco fecha logo depois da palavra
    de impacto, para ela ser a linha de baixo dele.
    """
    if not palavras:
        return []
    alvo = indice_impacto([p[0] for p in palavras]) if impacto else -1
    blocos, cur = [], []
    for i, (txt, _a, b) in enumerate(palavras):
        if cur and (len(cur) >= MAX_PALAVRAS or b - palavras[cur[0]][1] > MAX_BLOCO_S):
            blocos.append(cur)
            cur = []
        cur.append(i)
        if i == alvo or (len(cur) >= 2 and (_FIM.search(txt) or _PAUSA.search(txt))):
            blocos.append(cur)
            cur = []
    if cur:
        blocos.append(cur)
    # bloco de uma palavra só gruda no vizinho, menos o da palavra de impacto
    i = 0
    while i < len(blocos) and len(blocos) > 1:
        bl = blocos[i]
        if len(bl) == 1 and bl[0] != alvo:
            ant = blocos[i - 1] if i > 0 else None
            prox = blocos[i + 1] if i + 1 < len(blocos) else None
            if ant is not None and len(ant) < MAX_PALAVRAS and ant[-1] != alvo:
                ant.extend(bl)
                del blocos[i]
                continue
            if prox is not None and len(prox) < MAX_PALAVRAS:
                prox[:0] = bl
                del blocos[i]
                continue
        i += 1
    return blocos


def dividir(txts: list[str], impacto: bool = False) -> int:
    """
    Onde começa a linha de baixo, em índice do bloco (`len` = sem linha de
    baixo). Ela pega a última palavra forte e o que vem depois dela ("pensada
    para", "verdade"); a de cima nunca fica vazia.
    """
    n = len(txts)
    if impacto:
        return n - 1
    if n <= 1:
        return n
    k = -1
    for i in range(n - 1, -1, -1):
        if not _vazia(txts[i]):
            k = i
            break
    if k <= 0:
        return n
    return max(k, n - 3)


@dataclass
class Bloco:
    n: int
    ini: float
    fim: float
    cima: list[tuple[str, float]]       # palavra mostrada, quando é dita
    baixo: str
    t_baixo: float
    impacto: bool
    _layout: object = field(default=None, repr=False)


def montar_blocos(c: dict, karaoke: bool = True, base: int = 0) -> list[Bloco]:
    ps = palavras_da_legenda(c)
    impacto = bool(c.get("enfase"))
    grupos = blocos_da_legenda(ps, impacto)
    alvo = indice_impacto([p[0] for p in ps]) if impacto else -1
    out = []
    for gi, g in enumerate(grupos):
        txts = [ps[i][0] for i in g]
        imp = alvo in g and g[-1] == alvo
        corte = dividir(txts, imp)
        ini = ps[g[0]][1]
        fim = ps[grupos[gi + 1][0]][1] if gi + 1 < len(grupos) else float(c["endSec"])
        if fim <= ini:
            continue
        cima = [(_mostrada(ps[i][0]), ps[i][1] if karaoke else ini) for i in g[:corte]]
        baixo_idx = g[corte:]
        baixo = " ".join(_mostrada(ps[i][0]) for i in baixo_idx)
        t_baixo = (ps[baixo_idx[0]][1] if karaoke else ini) if baixo_idx else fim
        out.append(Bloco(n=base + len(out), ini=ini, fim=fim, cima=cima,
                         baixo=baixo, t_baixo=t_baixo, impacto=imp and bool(baixo)))
    return out


# ── desenho ───────────────────────────────────────────────────────────────
@dataclass
class _Layout:
    letras: list            # (TextBlock da letra, centro x, quando entra)
    topo_cima: float
    baixo: TextBlock | None
    brilho: TextBlock | None
    topo_baixo: float


class DuasVozes:
    def __init__(self, cfg: dict, width: int, height: int, registry, legendas: list[dict]):
        self.w, self.h, self.reg = width, height, registry
        self.k = (float(cfg.get("captionFontSize", 100) or 100) / 100.0) * (min(width, height) / 1080.0)
        self.cx = width / 2 + float(cfg.get("captionX", 0) or 0)
        self.pe = PE_CIMA * height - float(cfg.get("captionY", 0) or 0)
        self.cor = cfg.get("captionColor") or "#FFFFFF"
        self.destaque = cfg.get("captionHighlightColor") or "#E8940A"
        karaoke = cfg.get("captionKaraoke", True) is not False
        self._blocos: dict[int, list[Bloco]] = {}
        n = 0
        for c in legendas:
            bl = montar_blocos(c, karaoke, base=n)
            n += len(bl)
            self._blocos[id(c)] = bl
        self._letras: dict[tuple, TextBlock] = {}
        self._banda = None

    # estilos de cada papel, em px já na escala do projeto
    def _bloco_texto(self, papel: str, texto: str, escala: float = 1.0,
                     so_brilho: bool = False) -> TextBlock:
        k = self.k * escala
        if papel == "cima":
            return TextBlock(registry=self.reg, text=texto, css_family=FONTE_CIMA,
                             weight=800, font_size=TAM_CIMA * k, color=self.cor,
                             line_height=1.0, letter_spacing=ESP_CIMA * k,
                             shadows=[Shadow(0, 3 * k, 8 * k, "rgba(0,0,0,0.55)")])
        imp = papel == "impacto"
        tam, esp = (TAM_IMPACTO, ESP_IMPACTO) if imp else (TAM_BAIXO, ESP_BAIXO)
        if so_brilho:
            # o "foco" do reel: só o brilho, com a letra transparente
            return TextBlock(registry=self.reg, text=texto, css_family=FONTE_SERIFA,
                             weight=700, italic=True, font_size=tam * k,
                             color="rgba(0,0,0,0)", line_height=1.0,
                             letter_spacing=esp * k,
                             shadows=[Shadow(0, 0, (26 if imp else 18) * k, self.destaque)])
        sombras = ([Shadow(0, 0, 34 * k, _com_alfa(self.destaque, 0.70)),
                    Shadow(0, 8 * k, 16 * k, "rgba(0,0,0,0.45)")] if imp else
                   [Shadow(0, 0, 22 * k, _com_alfa(self.destaque, 0.45)),
                    Shadow(0, 5 * k, 10 * k, "rgba(0,0,0,0.45)")])
        return TextBlock(registry=self.reg, text=texto, css_family=FONTE_SERIFA,
                         weight=700, italic=True, font_size=tam * k, color=self.destaque,
                         line_height=1.0, letter_spacing=esp * k, shadows=sombras)

    def _cabendo(self, papel: str, texto: str, so_brilho: bool = False):
        """O bloco no tamanho do estilo, ou menor se passar da largura útil."""
        tb = self._bloco_texto(papel, texto)
        limite = (LARGURA_IMPACTO if papel == "impacto" else LARGURA_UTIL) * self.w
        if tb.width > limite:
            esc = limite / tb.width
            tb = self._bloco_texto(papel, texto, esc)
            return tb, (self._bloco_texto(papel, texto, esc, True) if so_brilho else None), esc
        return tb, (self._bloco_texto(papel, texto, 1.0, True) if so_brilho else None), 1.0

    def _layout(self, b: Bloco) -> _Layout:
        if b._layout is not None:
            return b._layout
        letras, topo_cima = [], 0.0
        if b.cima:
            linha = " ".join(p for p, _ in b.cima)
            tb, _, esc = self._cabendo("cima", linha)
            topo_cima = self.pe - tb.baseline_offset
            esquerda = self.cx - tb.width / 2
            # dono de cada caractere: (palavra, posição dentro dela)
            dono = []
            for wi, (p, _) in enumerate(b.cima):
                if wi:
                    dono.append(None)
                dono.extend((wi, li) for li in range(len(p)))
            for j, ch in enumerate(linha):
                if dono[j] is None:
                    continue
                wi, li = dono[j]
                # borda esquerda da letra j: o prefixo até ela, menos ela
                # mesma — assim o kerning com a anterior entra na conta
                x = esquerda + tb.measure(linha[:j + 1]) - tb.measure(ch)
                chave = (ch, round(esc, 4))
                lt = self._letras.get(chave)
                if lt is None:
                    lt = self._bloco_texto("cima", ch, esc)
                    self._letras[chave] = lt
                # quarto de pixel: limita as imagens em cache por letra
                cx = round((x + lt.width / 2) * 4) / 4
                letras.append((lt, cx, b.cima[wi][1] + li * PASSO_LETRA))
        baixo = brilho = None
        topo_baixo = 0.0
        if b.baixo:
            papel = "impacto" if b.impacto else "baixo"
            baixo, brilho, esc = self._cabendo(papel, b.baixo, so_brilho=True)
            desce = (DESCE_IMPACTO if b.impacto else DESCE_BAIXO) * self.k
            topo_baixo = self.pe + desce - baixo.baseline_offset
        b._layout = _Layout(letras, topo_cima, baixo, brilho, topo_baixo)
        return b._layout

    def bloco_em(self, c: dict, t: float) -> Bloco | None:
        for b in self._blocos.get(id(c), ()):
            if b.ini <= t < b.fim:
                return b
        return None

    def signature(self, c: dict, t: float):
        b = self.bloco_em(c, t)
        if b is None:
            return ("dv-vazio",)
        L = self._layout(b)
        anim, vis = False, 0
        for _lt, _x, t0 in L.letras:
            e = t - t0
            if e > 0:
                vis += 1
                if e < DUR_LETRA:
                    anim = True
        baixo = L.baixo is not None and t >= b.t_baixo
        if baixo and t - b.t_baixo < (DUR_IMPACTO if b.impacto else DUR_BAIXO):
            anim = True
        if not vis and not baixo:
            return ("dv-vazio",)
        if anim:
            return ("dv-anim", b.n, round(t, 4))
        return ("dv", b.n, vis, baixo)

    def draw(self, canvas: skia.Canvas, c: dict, t: float):
        b = self.bloco_em(c, t)
        if b is None:
            return
        L = self._layout(b)
        # 1. a linha de baixo (ou o impacto) vai POR BAIXO da linha de cima
        if L.baixo is not None and t >= b.t_baixo:
            dur = DUR_IMPACTO if b.impacto else DUR_BAIXO
            sobe = 0.0 if b.impacto else SOBE_BAIXO * self.k
            p = (t - b.t_baixo) / dur
            if p >= 1:
                L.baixo.draw_flat(canvas, self.cx, L.topo_baixo)
            else:
                q = out_cubic(p)
                # o brilho sozinho sobe até 0,85 em 35% do tempo e volta a 0;
                # a letra nítida acende por cima dele
                g = 0.85 * (p / 0.35 if p < 0.35 else (1 - p) / 0.65)
                canvas.save()
                canvas.translate(0, sobe * (1 - q))
                L.brilho.draw(canvas, self.cx, L.topo_baixo, opacity=g)
                L.baixo.draw(canvas, self.cx, L.topo_baixo, opacity=q)
                canvas.restore()
        # 2. a linha de cima, letra a letra: cada uma sobe 22 px e acende
        sobe = SOBE_LETRA * self.k
        for lt, x, t0 in L.letras:
            e = t - t0
            if e <= 0:
                continue
            if e >= DUR_LETRA:
                lt.draw_flat(canvas, x, L.topo_cima)
                continue
            q = out_cubic(e / DUR_LETRA)
            canvas.save()
            canvas.translate(0, sobe * (1 - q))
            lt.draw(canvas, x, L.topo_cima, opacity=q)
            canvas.restore()

    def quadro_vitrine(self, c: dict) -> float | None:
        """Instante em que o primeiro bloco já está inteiro (miniatura do painel)."""
        bl = self._blocos.get(id(c)) or []
        if not bl:
            return None
        b = bl[0]
        return max(b.ini, b.fim - 0.02)

    def band(self) -> tuple[float, float]:
        """
        Faixa vertical de qualquer quadro. A altura da tinta só depende da
        fonte, não do texto: mede com o tamanho cheio (o que encolhe pra caber
        fica dentro) e soma a subida das entradas.
        """
        if self._banda is not None:
            return self._banda
        topo, base = math.inf, -math.inf
        todos = [b for bl in self._blocos.values() for b in bl]
        if not todos:
            self._banda = (0.0, 0.0)
            return self._banda
        papeis = [("cima", 0.0, SOBE_LETRA)]
        if any(b.baixo and not b.impacto for b in todos):
            papeis.append(("baixo", DESCE_BAIXO, SOBE_BAIXO))
        if any(b.impacto for b in todos):
            papeis.append(("impacto", DESCE_IMPACTO, 0.0))
        for papel, desce, sobe in papeis:
            for so_brilho in ((False,) if papel == "cima" else (False, True)):
                tb = self._bloco_texto(papel, "Ág", so_brilho=so_brilho)
                bt = self.pe + desce * self.k - tb.baseline_offset
                r = tb.ink_bounds(self.cx, bt)
                topo = min(topo, r.top())
                base = max(base, r.bottom() + sobe * self.k)
        self._banda = (topo, base)
        return self._banda
