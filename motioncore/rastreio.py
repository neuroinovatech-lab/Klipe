"""Rastreio do MediaPipe: nomes dos pontos, leitura e o caminho ate a tela.

`tools/assistant_vision.py track` grava, por quadro, os pontos de 0 a 1 no
quadro do projeto com o video em `cover` (o mesmo espaco do recorte da
pessoa). Na tela o video principal ainda passa pelo zoom e pela
transformacao do clipe; `tela()` faz as mesmas contas do render
(`forge_render.build_zoom_expression` e `main_video_transform_filters`), para
o ponto cair onde a pessoa aparece.

Nomes dos pontos, sempre `grupo.parte`, lados do corpo da PESSOA (num video
sem espelho, a mao direita dela aparece na esquerda da tela; video de selfie
espelhado: `espelhado=True` troca os lados):

  mao_direita.* / mao_esquerda.* / mao.* (a mao que aparecer mais)
      pulso, palma, centro e {polegar,indicador,medio,anelar,minimo}_{base,meio,junta,ponta}
  corpo.*   33 pontos (nariz, ombro_esquerdo, cotovelo_direito, pulso_esquerdo,
            quadril_direito, joelho_*, tornozelo_*, calcanhar_*, pe_*...) + peito, quadril
  rosto.* / rosto2.*   olho_esquerdo, boca, nariz, testa, queixo, sobrancelha_*...
            + centro (meio do rosto)
  objeto.<tipo>   centro do objeto (copo, celular, garrafa... ou o nome em ingles)

Este modulo so usa a biblioteca padrao: o script do Claude e os testes o
importam sem MediaPipe.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from .video_transform import normalize, project_point

# ── nomes ─────────────────────────────────────────────────────────────────
DEDOS = ("polegar", "indicador", "medio", "anelar", "minimo")
JUNTAS = ("base", "meio", "junta", "ponta")
MAO = {"pulso": (0,), "palma": (0, 5, 9, 13, 17), "centro": tuple(range(21))}
for _d, _dedo in enumerate(DEDOS):
    for _j, _junta in enumerate(JUNTAS):
        MAO[f"{_dedo}_{_junta}"] = (1 + 4 * _d + _j,)

_CORPO = ("nariz olho_esquerdo_dentro olho_esquerdo olho_esquerdo_fora olho_direito_dentro olho_direito "
          "olho_direito_fora orelha_esquerda orelha_direita boca_esquerda boca_direita ombro_esquerdo "
          "ombro_direito cotovelo_esquerdo cotovelo_direito pulso_esquerdo pulso_direito minimo_esquerdo "
          "minimo_direito indicador_esquerdo indicador_direito polegar_esquerdo polegar_direito "
          "quadril_esquerdo quadril_direito joelho_esquerdo joelho_direito tornozelo_esquerdo "
          "tornozelo_direito calcanhar_esquerdo calcanhar_direito pe_esquerdo pe_direito").split()
CORPO = {nome: (i,) for i, nome in enumerate(_CORPO)}
CORPO.update({"peito": (11, 12), "quadril": (23, 24), "cabeca": (0, 7, 8),
              "mao_esquerda": (15, 17, 19), "mao_direita": (16, 18, 20)})

# indice na malha de 478 pontos (o rastreio guarda so estes; ver FACE_POINTS)
ROSTO = {"nariz": (1,), "nariz_ponta": (4,), "nariz_topo": (6,), "entre_olhos": (168,), "testa": (10,),
         "queixo": (152,), "olho_direito": (468,), "olho_esquerdo": (473,), "olhos": (468, 473),
         "olho_direito_fora": (33,), "olho_direito_dentro": (133,), "olho_esquerdo_fora": (263,),
         "olho_esquerdo_dentro": (362,), "palpebra_direita_cima": (159,), "palpebra_direita_baixo": (145,),
         "palpebra_esquerda_cima": (386,), "palpebra_esquerda_baixo": (374,), "boca": (13, 14),
         "boca_direita": (61,), "boca_esquerda": (291,), "labio_cima": (13,), "labio_baixo": (14,),
         "labio_cima_fora": (0,), "labio_baixo_fora": (17,), "sobrancelha_direita": (105,),
         "sobrancelha_esquerda": (334,), "sobrancelha_direita_fora": (70,), "sobrancelha_esquerda_fora": (300,),
         "lado_direito": (234,), "lado_esquerdo": (454,), "bochecha_direita": (50,), "bochecha_esquerda": (280,)}

GESTOS = {"Thumb_Up": "joinha", "Thumb_Down": "polegar para baixo", "Victory": "V de vitoria",
          "Pointing_Up": "apontando para cima", "Open_Palm": "mao aberta", "Closed_Fist": "punho fechado",
          "ILoveYou": "eu te amo (libras/rock)"}

# os 80 tipos do detector (COCO), em portugues
OBJETOS_PT = dict(zip(
    ("person bicycle car motorcycle airplane bus train truck boat traffic_light fire_hydrant stop_sign "
     "parking_meter bench bird cat dog horse sheep cow elephant bear zebra giraffe backpack umbrella handbag "
     "tie suitcase frisbee skis snowboard sports_ball kite baseball_bat baseball_glove skateboard surfboard "
     "tennis_racket bottle wine_glass cup fork knife spoon bowl banana apple sandwich orange broccoli carrot "
     "hot_dog pizza donut cake chair couch potted_plant bed dining_table toilet tv laptop mouse remote "
     "keyboard cell_phone microwave oven toaster sink refrigerator book clock vase scissors teddy_bear "
     "hair_drier toothbrush").split(),
    ("pessoa bicicleta carro moto aviao onibus trem caminhao barco semaforo hidrante placa_pare parquimetro "
     "banco passaro gato cachorro cavalo ovelha vaca elefante urso zebra girafa mochila guarda_chuva bolsa "
     "gravata mala frisbee esqui snowboard bola pipa taco_beisebol luva_beisebol skate prancha raquete "
     "garrafa taca copo garfo faca colher tigela banana maca sanduiche laranja brocolis cenoura cachorro_quente "
     "pizza rosquinha bolo cadeira sofa planta cama mesa vaso_sanitario tv notebook mouse controle teclado "
     "celular microondas forno torradeira pia geladeira livro relogio vaso tesoura ursinho secador "
     "escova_de_dentes").split()))
OBJETOS_EN = {pt: en for en, pt in OBJETOS_PT.items()}

ROTULO_MAO = {"Right": "direita", "Left": "esquerda"}


def _espelhar(nome: str) -> str:
    return (nome.replace("direit", "\0").replace("esquerd", "direit").replace("\0", "esquerd"))


# ── arquivo ───────────────────────────────────────────────────────────────
class Rastreio:
    """Um arquivo de rastreio carregado, com os pontos por nome."""

    def __init__(self, dados: dict, origem: str | None = None):
        self.d = dados
        self.origem = origem
        self.fps = float(dados["fps"])
        self.ini = float(dados["startSec"])
        self.fim = float(dados["endSec"])
        self.n = int(dados["quadros"])
        self.W = int(dados.get("largura", 1080))
        self.H = int(dados.get("altura", 1920))
        self.idx_rosto = {q: k for k, q in enumerate(dados.get("rosto_indices") or [])}
        self.maos = self._separar_maos() if dados.get("maos") else {}
        cont = {l: sum(1 for m in v if m) for l, v in self.maos.items()}
        self._principal = max(cont, key=cont.get) if cont else "direita"

    @classmethod
    def abrir(cls, caminho) -> "Rastreio":
        caminho = Path(caminho)
        return cls(json.loads(caminho.read_text(encoding="utf8")), str(caminho))

    def cobre(self, a: float, b: float) -> bool:
        return self.ini - 1e-3 <= a and b <= self.fim + 1e-3

    def quadro(self, t: float) -> float:
        return (t - self.ini) * self.fps

    # As maos chegam "Left"/"Right" com a confianca do modelo, que as vezes
    # troca de lado por um quadro. Cada mao vai para o lado mais coerente com
    # o rotulo E com onde o pulso estava (continuidade), e isso estabiliza.
    def _separar_maos(self):
        lados = ("direita", "esquerda")
        saida = {l: [None] * self.n for l in lados}
        ult = {l: None for l in lados}
        janela = 0.5 * self.fps
        asp = self.W / self.H

        def custo(m, lado, i):
            c = 0.0 if ROTULO_MAO.get(m.get("lado")) == lado else 0.12
            u = ult[lado]
            if u is None or i - u[0] > janela:
                return c + 0.15
            p = m["p"][0]
            return c + math.hypot((p[0] - u[1][0]) * asp, p[1] - u[1][1])

        for i, maos in enumerate(self.d["maos"][: self.n]):
            if not maos:
                continue
            maos = sorted(maos, key=lambda m: -float(m.get("s", 0)))[:2]
            if len(maos) == 1:
                par = {min(lados, key=lambda l: custo(maos[0], l, i)): maos[0]}
            else:
                a, b = maos
                direto = custo(a, "direita", i) + custo(b, "esquerda", i)
                trocado = custo(a, "esquerda", i) + custo(b, "direita", i)
                par = {"direita": a, "esquerda": b} if direto <= trocado else {"direita": b, "esquerda": a}
            for lado, m in par.items():
                saida[lado][i] = m
                ult[lado] = (i, m["p"][0][:2])
        return saida

    def mao_principal(self) -> str:
        return self._principal

    # ── um ponto num quadro inteiro ──
    def _no_quadro(self, grupo: str, parte: str, i: int):
        """(x, y) de 0 a 1 no quadro `i`, ou None se nao foi visto."""
        if not 0 <= i < self.n:
            return None
        if grupo.startswith("mao"):
            lado = grupo.split("_", 1)[1] if "_" in grupo else self.mao_principal()
            m = (self.maos.get(lado) or [None] * self.n)[i]
            idx = MAO.get(parte)
            if m is None or idx is None:
                return None
            return _media([m["p"][k] for k in idx])
        if grupo in ("corpo", "corpo2"):
            pessoas = (self.d.get("corpo") or [None] * self.n)[i] or []
            k = 1 if grupo == "corpo2" else 0
            idx = CORPO.get(parte)
            if len(pessoas) <= k or idx is None:
                return None
            pts = [pessoas[k][q] for q in idx]
            if min(p[3] for p in pts) < 0.3:          # o modelo nao esta vendo esse ponto
                return None
            return _media(pts)
        if grupo in ("rosto", "rosto2"):
            rostos = (self.d.get("rosto") or [None] * self.n)[i] or []
            k = 1 if grupo == "rosto2" else 0
            if len(rostos) <= k:
                return None
            r = rostos[k]
            if parte == "centro":
                c = r["caixa"]
                return ((c[0] + c[2]) / 2, (c[1] + c[3]) / 2)
            idx = ROSTO.get(parte)
            if idx is None or any(q not in self.idx_rosto for q in idx):
                return None
            return _media([r["p"][self.idx_rosto[q]] for q in idx])
        if grupo == "objeto":
            return self._objeto(parte, i)
        return None

    def _objeto(self, parte: str, i: int, alcance: float = 1.0):
        """Centro do objeto: o detector roda poucas vezes por segundo, entao
        interpola entre os quadros analisados mais proximos que o viram."""
        rot = OBJETOS_EN.get(parte, parte).replace("_", " ")
        objs = self.d.get("objetos") or []

        def caixa(j):
            if not 0 <= j < len(objs) or objs[j] is None:
                return None
            achados = [o for o in objs[j] if o["r"] == rot]
            if not achados:
                return False
            o = max(achados, key=lambda o: o["s"])
            c = o["c"]
            return (c[0] + c[2] / 2, c[1] + c[3] / 2)

        aqui = caixa(i)
        if aqui is not None:
            return aqui or None
        lim = int(alcance * self.fps)
        antes = depois = None
        for j in range(i - 1, max(-1, i - lim - 1), -1):
            c = caixa(j)
            if c is not None:
                antes = (j, c) if c else None
                break
        for j in range(i + 1, min(len(objs), i + lim + 1)):
            c = caixa(j)
            if c is not None:
                depois = (j, c) if c else None
                break
        if antes and depois:
            f = (i - antes[0]) / (depois[0] - antes[0])
            return tuple(a + (b - a) * f for a, b in zip(antes[1], depois[1]))
        return None

    def ponto(self, nome: str, t: float, espelhado: bool = False):
        """(x, y) de 0 a 1 no tempo `t` (s da timeline), interpolado entre quadros."""
        grupo, parte = _separar(nome, espelhado)
        q = self.quadro(t)
        i0 = int(math.floor(q + 1e-6))
        a = self._no_quadro(grupo, parte, i0)
        b = self._no_quadro(grupo, parte, i0 + 1)
        f = q - i0
        if a and b:
            return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
        return a if f < 0.5 or not b else b

    def tamanho(self, nome: str, t: float, espelhado: bool = False):
        """Tamanho de referencia do grupo do ponto, em fracao da ALTURA do
        quadro: mao = pulso ate a base do dedo medio; rosto = largura do rosto;
        corpo = distancia entre os ombros; objeto = diagonal da caixa."""
        grupo, parte = _separar(nome, espelhado)
        i = int(round(self.quadro(t)))
        asp = self.W / self.H

        def dist(p, q):
            return math.hypot((p[0] - q[0]) * asp, p[1] - q[1]) if p and q else None

        if grupo.startswith("mao"):
            return dist(self._no_quadro(grupo, "pulso", i), self._no_quadro(grupo, "medio_base", i))
        if grupo.startswith("rosto"):
            return dist(self._no_quadro(grupo, "lado_direito", i), self._no_quadro(grupo, "lado_esquerdo", i))
        if grupo.startswith("corpo"):
            return dist(self._no_quadro(grupo, "ombro_direito", i), self._no_quadro(grupo, "ombro_esquerdo", i))
        if grupo == "objeto":
            rot = OBJETOS_EN.get(parte, parte).replace("_", " ")
            objs = self.d.get("objetos") or []
            for j in sorted(range(len(objs)), key=lambda j: abs(j - i))[: int(self.fps)]:
                achados = [o for o in (objs[j] or []) if o["r"] == rot]
                if achados:
                    c = max(achados, key=lambda o: o["s"])["c"]
                    return math.hypot(c[2] * asp, c[3])
        return None

    def gesto(self, lado: str, i: int):
        m = (self.maos.get(lado) or [None] * self.n)[i] if 0 <= i < self.n else None
        if not m or m.get("g") in (None, "None"):
            return None
        return m["g"], float(m.get("gs", 0))

    def nomes(self) -> list[str]:
        """Grupos que este rastreio tem, com as partes que existem."""
        out = []
        if self.maos:
            out += [f"{g}.<{'|'.join(MAO)}>" for g in ("mao_direita", "mao_esquerda", "mao")]
        if self.d.get("corpo"):
            out.append(f"corpo.<{'|'.join(CORPO)}>")
        if self.d.get("rosto"):
            out.append(f"rosto.<centro|{'|'.join(ROSTO)}>")
        if self.d.get("objetos"):
            vistos = sorted({o["r"] for f in self.d["objetos"] if f for o in f})
            out += [f"objeto.{OBJETOS_PT.get(r.replace(' ', '_'), r)}" for r in vistos]
        return out


def _separar(nome: str, espelhado: bool):
    if "." not in nome:
        raise ValueError(f"ponto '{nome}' sem grupo: use grupo.parte (ex.: mao_direita.palma)")
    grupo, parte = nome.split(".", 1)
    if espelhado:
        grupo, parte = _espelhar(grupo), _espelhar(parte)
    conhecidos = {"mao": MAO, "mao_direita": MAO, "mao_esquerda": MAO, "corpo": CORPO, "corpo2": CORPO,
                  "rosto": ROSTO, "rosto2": ROSTO}
    if grupo == "objeto":
        return grupo, parte
    if grupo not in conhecidos:
        raise ValueError(f"grupo desconhecido '{grupo}' (mao, mao_direita, mao_esquerda, corpo, rosto, objeto)")
    if parte not in conhecidos[grupo] and not (grupo.startswith("rosto") and parte == "centro"):
        raise ValueError(f"'{parte}' nao existe em {grupo}. Partes: {', '.join(conhecidos[grupo])}")
    return grupo, parte


def _media(pts):
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


# ── do quadro analisado ate a tela (as contas do render) ───────────────────
def _ease(nome, p):
    if nome == "easeInOut":
        return 2 * p * p if p < 0.5 else 1 - (-2 * p + 2) ** 2 / 2
    if nome == "easeIn":
        return p ** 3
    if nome == "easeOut":
        return 1 - (1 - p) ** 3
    if nome == "smooth":
        return p * p * (3 - 2 * p)
    return p


def zoom_em(cfg: dict, t: float) -> tuple[float, float]:
    """(fator, originY em %) do zoom do video principal no tempo t.

    Espelho de forge_render.build_zoom_expression: o PRIMEIRO zoom da lista
    que contem t vence; zooms nunca somam."""
    for z in cfg.get("zooms") or []:
        s, e = float(z["startSec"]), float(z["endSec"])
        if e <= s or not s <= t < e:
            continue
        p = min(1.0, max(0.0, (t - s) / (e - s)))
        i = float(z.get("intensity", 1)) - 1.0
        d = z.get("direction")
        if d == 'framing':
            from .camera_grade import framing
            scale, _, dy = framing(z, t)
            return scale, 50 - 100*dy/((scale-1)*cfg.get('height',1920)) if scale!=1 else 50
        if d == "slowIn":
            v = i * p ** 1.7
        elif d == "breathe":
            v = i * math.sin(math.pi * p)
        elif d == "hardIn":
            v = i
        elif d == "in":
            v = i * _ease(z.get("easing", "linear"), p)
        elif d == "out":
            v = i * (1 - _ease(z.get("easing", "linear"), p))
        else:
            v = 0.0
        return 1.0 + v, float(z.get("originY", 40))
    return 1.0, 50.0


def clipe_em(cfg: dict, t: float) -> dict:
    clips = cfg.get("videoClips") or [{
        "startSec": 0, "endSec": cfg.get("videoDuration", 0),
        "posX": cfg.get("videoPosX", 0), "posY": cfg.get("videoPosY", 0),
        "scale": cfg.get("videoBaseScale", 1), "rotation": cfg.get("videoRotation", 0)}]
    for c in clips:
        try:
            if float(c.get("startSec", 0)) <= t < float(c.get("endSec", 0)):
                return c
        except (TypeError, ValueError):
            continue
    return {}


def tela(cfg: dict, t: float, xn: float, yn: float) -> tuple[float, float]:
    """Ponto (0 a 1, quadro analisado) -> pixels na tela do projeto no tempo t."""
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    x, y = xn * W, yn * H
    z, oy = zoom_em(cfg, t)
    if abs(z - 1) > 1e-9:
        x = x * z - W * (z - 1) / 2
        y = y * z - H * (z - 1) * oy / 100
    active = next((c for c in cfg.get('zooms',[]) if c['startSec']<=t<c['endSec']),{})
    if active.get('direction')=='framing':
        from .camera_grade import framing
        scale, dx, dy = framing(active,t)
        x = (xn-.5)*W*scale + W/2 + dx
        y = (yn-.5)*H*scale + H/2 + dy
    tf = normalize(clipe_em(cfg, t), W, H)
    if tf != normalize({}, W, H):
        x, y = project_point(tf, W, H, x, y)
    return x, y


def homografia(cfg: dict, t: float):
    """Matriz 3x3 (lista) que leva o quadro analisado, em pixels do projeto,
    para a tela no tempo t. Zoom e transformacao do clipe sao projetivos,
    entao quatro cantos bastam."""
    W, H = int(cfg.get("width", 1080)), int(cfg.get("height", 1920))
    src = [(0, 0), (W, 0), (W, H), (0, H)]
    dst = [tela(cfg, t, x / W, y / H) for x, y in src]
    return _resolver_homografia(src, dst)


def _resolver_homografia(src, dst):
    A, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    h = _gauss(A, b)
    return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1.0]]


def _gauss(A, b):
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for c in range(n):
        p = max(range(c, n), key=lambda r: abs(M[r][c]))
        M[c], M[p] = M[p], M[c]
        for r in range(n):
            if r != c and M[c][c]:
                f = M[r][c] / M[c][c]
                M[r] = [a - f * bb for a, bb in zip(M[r], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def inverter(H):
    a, b, c = H[0]; d, e, f = H[1]; g, h, i = H[2]
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    inv = [[(e * i - f * h), -(b * i - c * h), (b * f - c * e)],
           [-(d * i - f * g), (a * i - c * g), -(a * f - c * d)],
           [(d * h - e * g), -(a * h - b * g), (a * e - b * d)]]
    return [[v / det for v in row] for row in inv]


def aplicar(H, x, y):
    w = H[2][0] * x + H[2][1] * y + H[2][2]
    return ((H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w)


# ── serie no tempo: buracos, suavizacao, keyframes ─────────────────────────
def preencher(vals: list, max_lacuna: int):
    """Liga buracos de ate `max_lacuna` amostras em linha reta; os maiores
    seguram a ultima posicao vista (ou a primeira, no comeco). Devolve
    (lista sem None, lista de buracos longos (i0, i1)) ou (None, ...) se
    nenhum valor existe."""
    n = len(vals)
    vistos = [i for i, v in enumerate(vals) if v is not None]
    if not vistos:
        return None, [(0, n - 1)] if n else []
    out = list(vals)
    longos = []
    for i in range(vistos[0]):
        out[i] = vals[vistos[0]]
    if vistos[0] > max_lacuna:
        longos.append((0, vistos[0] - 1))
    for a, b in zip(vistos, vistos[1:]):
        if b - a <= 1:
            continue
        if b - a - 1 <= max_lacuna:
            for i in range(a + 1, b):
                f = (i - a) / (b - a)
                out[i] = tuple(p + (q - p) * f for p, q in zip(vals[a], vals[b]))
        else:
            for i in range(a + 1, b):
                out[i] = vals[a]
            longos.append((a + 1, b - 1))
    for i in range(vistos[-1] + 1, n):
        out[i] = vals[vistos[-1]]
    if n - 1 - vistos[-1] > max_lacuna:
        longos.append((vistos[-1] + 1, n - 1))
    return out, longos


def suavizar(vals: list, sigma: float) -> list:
    """Media gaussiana de ida e volta (sem atraso), espelhando as pontas."""
    if sigma <= 0.05 or len(vals) < 3:
        return list(vals)
    r = max(1, int(math.ceil(3 * sigma)))
    pesos = [math.exp(-0.5 * (k / sigma) ** 2) for k in range(-r, r + 1)]
    n = len(vals)
    dim = len(vals[0])
    out = []
    for i in range(n):
        acc = [0.0] * dim
        tot = 0.0
        for k, w in zip(range(-r, r + 1), pesos):
            j = i + k
            if j < 0:
                j = -j
            if j >= n:
                j = 2 * (n - 1) - j
            j = min(n - 1, max(0, j))
            for d in range(dim):
                acc[d] += w * vals[j][d]
            tot += w
        out.append(tuple(a / tot for a in acc))
    return out


def simplificar(ts: list, vs: list, tol: float) -> list[int]:
    """Indices que ficam (Ramer-Douglas-Peucker na vertical): entre dois
    keyframes lineares, nenhuma amostra fica mais de `tol` fora da reta."""
    n = len(ts)
    if n <= 2:
        return list(range(n))
    manter = {0, n - 1}
    pilha = [(0, n - 1)]
    while pilha:
        a, b = pilha.pop()
        pior, k = -1.0, -1
        for i in range(a + 1, b):
            f = (ts[i] - ts[a]) / (ts[b] - ts[a]) if ts[b] > ts[a] else 0
            err = abs(vs[i] - (vs[a] + (vs[b] - vs[a]) * f))
            if err > pior:
                pior, k = err, i
        if k > 0 and pior > tol:
            manter.add(k)
            pilha += [(a, k), (k, b)]
    return sorted(manter)


def keyframes(ts: list, vs: list, tol: float, casas: int = 2) -> list:
    idx = simplificar(ts, vs, tol)
    return [[round(ts[i], 4), round(vs[i], casas), "linear"] for i in idx]
