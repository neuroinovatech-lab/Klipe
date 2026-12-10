"""Rastreio do MediaPipe: as contas que levam um ponto do video para a tela.

- `zoom_em` faz a mesma conta da expressao de zoom do render
  (forge_render.build_zoom_expression), avaliada aqui em Python;
- `tela` com zoom e transformacao do clipe; homografia e inversa;
- maos: rotulo que pisca nao troca a mao de lado;
- buracos, suavizacao e enxugamento de keyframes.
Nada aqui precisa do MediaPipe.
"""
import math
import re
import unittest

from forge_render import build_zoom_expression
from motioncore import rastreio as R


def avaliar_ffmpeg(expr: str, t: float) -> float:
    """Avalia a expressao do ffmpeg que o render gera para o zoom."""
    e = expr.replace("\\,", ",")
    e = re.sub(r"\bif\(", "_if(", e)
    amb = {"t": t, "between": lambda x, a, b: 1.0 if a <= x <= b else 0.0,
           "clip": lambda x, a, b: min(b, max(a, x)), "lt": lambda a, b: 1.0 if a < b else 0.0,
           "pow": pow, "sin": math.sin, "_if": lambda c, a, b: a if c else b}
    return eval(e, {"__builtins__": {}}, amb)


ZOOMS = [
    {"startSec": 1, "endSec": 3, "direction": "in", "intensity": 1.3, "easing": "easeInOut", "originY": 30},
    {"startSec": 2.5, "endSec": 5, "direction": "out", "intensity": 1.5, "easing": "smooth"},
    {"startSec": 6, "endSec": 8, "direction": "breathe", "intensity": 1.2},
    {"startSec": 9, "endSec": 10, "direction": "slowIn", "intensity": 1.25, "originY": 60},
    {"startSec": 11, "endSec": 12, "direction": "hardIn", "intensity": 1.4},
    {"startSec": 13, "endSec": 14, "direction": "in", "intensity": 1.2, "easing": "easeOut"},
]


class Zoom(unittest.TestCase):
    def test_mesma_conta_do_render(self):
        cfg = {"zooms": ZOOMS}
        fator, origem = build_zoom_expression(cfg)
        for k in range(0, 150):
            t = k * 0.1 + 0.0137          # longe das bordas das janelas
            z, oy = R.zoom_em(cfg, t)
            self.assertAlmostEqual(z, avaliar_ffmpeg(fator, t), places=6, msg=f"fator em {t}")
            if abs(z - 1) > 1e-9:
                self.assertAlmostEqual(oy, avaliar_ffmpeg(origem, t), places=6, msg=f"origem em {t}")

    def test_sem_zoom(self):
        self.assertEqual(R.zoom_em({}, 3.0)[0], 1.0)


class Tela(unittest.TestCase):
    cfg = {"width": 1080, "height": 1920}

    def test_sem_nada_e_proporcional(self):
        self.assertEqual(R.tela(self.cfg, 1.0, 0.25, 0.5), (270.0, 960.0))

    def test_zoom_cresce_em_volta_da_origem(self):
        cfg = {**self.cfg, "zooms": [{"startSec": 0, "endSec": 2, "direction": "hardIn", "intensity": 2,
                                      "originY": 50}]}
        self.assertEqual(R.tela(cfg, 1.0, 0.5, 0.5), (540.0, 960.0))      # o centro fica
        x, y = R.tela(cfg, 1.0, 0.75, 0.75)
        self.assertAlmostEqual(x, 1080 * 0.75 * 2 - 540)
        self.assertAlmostEqual(y, 1920 * 0.75 * 2 - 960)

    def test_transformacao_do_clipe(self):
        cfg = {**self.cfg, "videoClips": [{"startSec": 0, "endSec": 5, "posX": 100, "posY": -50, "scale": 0.5}]}
        x, y = R.tela(cfg, 1.0, 0.5, 0.5)
        self.assertAlmostEqual(x, 640)
        self.assertAlmostEqual(y, 910)
        x, y = R.tela(cfg, 1.0, 0.0, 0.0)            # canto: metade do tamanho, deslocado
        self.assertAlmostEqual(x, 540 - 270 + 100)
        self.assertAlmostEqual(y, 960 - 480 - 50)
        self.assertEqual(R.tela(cfg, 6.0, 0.0, 0.0), (0.0, 0.0))   # fora do clipe

    def test_homografia_e_inversa(self):
        cfg = {**self.cfg, "zooms": [{"startSec": 0, "endSec": 4, "direction": "in", "intensity": 1.3}],
               "videoClips": [{"startSec": 0, "endSec": 5, "posX": 30, "rotation": 12, "scale": 0.9}]}
        H = R.homografia(cfg, 2.0)
        inv = R.inverter(H)
        for xn, yn in ((0.1, 0.2), (0.5, 0.5), (0.9, 0.7)):
            alvo = R.tela(cfg, 2.0, xn, yn)
            x, y = R.aplicar(H, xn * 1080, yn * 1920)
            self.assertAlmostEqual(x, alvo[0], places=3)
            self.assertAlmostEqual(y, alvo[1], places=3)
            bx, by = R.aplicar(inv, *alvo)
            self.assertAlmostEqual(bx, xn * 1080, places=3)
            self.assertAlmostEqual(by, yn * 1920, places=3)


def mao(lado, x, y, s=0.95, g="None"):
    pts = [[x + 0.001 * k, y - 0.002 * k, 0] for k in range(21)]
    return {"lado": lado, "s": s, "g": g, "gs": 0.9, "p": pts}


def rastreio(maos, **extra):
    n = len(maos)
    return R.Rastreio({"versao": 1, "startSec": 10.0, "endSec": 10.0 + n / 30, "fps": 30, "quadros": n,
                       "largura": 1080, "altura": 1920, "rosto_indices": [], "maos": maos, **extra})


class Maos(unittest.TestCase):
    def test_rotulo_que_pisca_nao_troca_a_mao(self):
        quadros = [[mao("Right", 0.2, 0.8)] for _ in range(10)]
        quadros[5] = [mao("Left", 0.205, 0.8)]          # o modelo errou o lado por um quadro
        r = rastreio(quadros)
        self.assertTrue(all(r.maos["direita"][i] for i in range(10)))
        self.assertFalse(any(r.maos["esquerda"]))

    def test_duas_maos_seguem_a_posicao(self):
        quadros = [[mao("Right", 0.2, 0.8), mao("Left", 0.8, 0.8)] for _ in range(6)]
        quadros[3] = [mao("Left", 0.2, 0.8), mao("Right", 0.8, 0.8)]   # rotulos trocados
        r = rastreio(quadros)
        for i in range(6):
            self.assertLess(r.maos["direita"][i]["p"][0][0], 0.5)
            self.assertGreater(r.maos["esquerda"][i]["p"][0][0], 0.5)

    def test_ponto_interpola_e_espelha(self):
        quadros = [[mao("Right", 0.2 + 0.01 * i, 0.8)] for i in range(4)]
        r = rastreio(quadros)
        x, _ = r.ponto("mao_direita.pulso", 10.0 + 1.5 / 30)
        self.assertAlmostEqual(x, 0.215)
        self.assertIsNone(r.ponto("mao_esquerda.pulso", 10.05))
        self.assertIsNotNone(r.ponto("mao_esquerda.pulso", 10.05, espelhado=True))
        self.assertIsNotNone(r.ponto("mao.palma", 10.05))          # a mao que mais aparece

    def test_nome_errado_explica(self):
        r = rastreio([[mao("Right", 0.2, 0.8)]])
        with self.assertRaisesRegex(ValueError, "Partes"):
            r.ponto("mao_direita.dedao", 10.0)
        with self.assertRaisesRegex(ValueError, "grupo"):
            r.ponto("palma", 10.0)

    def test_objeto_interpola_entre_analises(self):
        objs = [None] * 7
        objs[0] = [{"r": "cup", "s": 0.8, "c": [0.1, 0.1, 0.2, 0.2]}]
        objs[6] = [{"r": "cup", "s": 0.8, "c": [0.3, 0.1, 0.2, 0.2]}]
        r = rastreio([[]] * 7, objetos=objs)
        x, y = r.ponto("objeto.copo", 10.0 + 3 / 30)
        self.assertAlmostEqual(x, 0.3)
        self.assertAlmostEqual(y, 0.2)


class Serie(unittest.TestCase):
    def test_preencher(self):
        vals = [None, (0, 0), None, (2, 2), None, None, None, (6, 6), None]
        out, longos = R.preencher(vals, 2)
        self.assertEqual(out[0], (0, 0))
        self.assertEqual(out[2], (1.0, 1.0))
        self.assertEqual(out[5], (2, 2))                     # buraco de 3 > 2: segura
        self.assertEqual(longos, [(4, 6)])
        self.assertEqual(out[-1], (6, 6))
        self.assertEqual(R.preencher([None, None], 3), (None, [(0, 1)]))

    def test_suavizar_sem_atraso(self):
        reta = [(float(i), 0.0) for i in range(30)]
        lisa = R.suavizar(reta, 2.0)
        for a, b in zip(reta[6:-6], lisa[6:-6]):
            self.assertAlmostEqual(a[0], b[0], places=6)       # reta nao anda
        degrau = [(0.0,)] * 10 + [(10.0,)] * 10
        lisa = R.suavizar(degrau, 1.5)
        self.assertAlmostEqual(lisa[9][0] + lisa[10][0], 10.0, places=6)   # simetrico

    def test_keyframes_enxutos_e_fieis(self):
        ts = [i / 30 for i in range(91)]
        vs = [100 * math.sin(t * 2) for t in ts]
        kf = R.keyframes(ts, vs, 1.0)
        self.assertLess(len(kf), 40)
        self.assertEqual(kf[0][0], 0.0)
        self.assertEqual(kf[-1][0], 3.0)
        for t, v in zip(ts, vs):                         # nenhuma amostra fica a mais de 1 px
            i = max(k for k in range(len(kf)) if kf[k][0] <= t + 1e-9)
            if i == len(kf) - 1:
                continue
            (t0, v0, _), (t1, v1, _) = kf[i], kf[i + 1]
            self.assertLessEqual(abs(v - (v0 + (v1 - v0) * (t - t0) / (t1 - t0))), 1.0 + 0.01)


if __name__ == "__main__":
    unittest.main()
