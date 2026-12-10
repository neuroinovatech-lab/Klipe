"""Legenda Duas Vozes: os pedaços, as duas linhas e o desenho.

Os textos e tempos são os do reel de teste do AutoEdit (2026-12-08), que tem
a legenda original queimada — é com ela que o estilo foi medido.

    python -m unittest discover -s tests -p "test_duas_vozes.py"
"""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

try:
    import skia  # noqa: F401
except ImportError:      # pragma: no cover
    skia = None


def leg(ini, fim, palavras, **extra):
    """Legenda com tempo de palavra: palavras = [(texto, inicio), ...]."""
    ws = [{"text": t, "start": a, "end": (palavras[i + 1][1] if i + 1 < len(palavras) else fim)}
          for i, (t, a) in enumerate(palavras)]
    return {"startSec": ini, "endSec": fim, "text": " ".join(t for t, _ in palavras), "words": ws, **extra}


ESCOLA = leg(0.083, 1.163, [("A", .083), ("escola", .223), ("foi", .463), ("pensada", .703)])
MEDIA = leg(3.859, 5.479, [("A", 3.859), ("média", 3.999), ("não", 4.419), ("existe.", 5.159)], enfase=True)
PALESTRA = leg(5.992, 7.792, [("Pensando", 5.992), ("nisso,", 6.5), ("eu", 6.952), ("vou", 7.1), ("trazer", 7.3)])


@unittest.skipIf(skia is None, "precisa do skia (motor do preview)")
class Pedacos(unittest.TestCase):
    def setUp(self):
        from motioncore import caption_duas_vozes as dv
        self.dv = dv

    def linhas(self, c, karaoke=True):
        return [([p for p, _ in b.cima], b.baixo, b.impacto) for b in self.dv.montar_blocos(c, karaoke)]

    def test_fim_do_pedaco_vai_para_a_serifa(self):
        self.assertEqual(self.linhas(ESCOLA), [(["A", "escola", "foi"], "pensada", False)])

    def test_palavra_de_impacto_e_a_ultima_forte_sem_o_ponto(self):
        self.assertEqual(self.linhas(MEDIA), [(["A", "média", "não"], "existe", True)])

    def test_virgula_fecha_o_pedaco(self):
        self.assertEqual(self.linhas(PALESTRA),
                         [(["Pensando"], "nisso", False), (["eu", "vou"], "trazer", False)])

    def test_linha_de_baixo_entra_quando_a_palavra_e_dita(self):
        b = self.dv.montar_blocos(ESCOLA)[0]
        self.assertEqual([t for _, t in b.cima], [.083, .223, .463])
        self.assertEqual((b.t_baixo, b.ini, b.fim), (.703, .083, 1.163))

    def test_sem_karaoke_tudo_entra_junto(self):
        b = self.dv.montar_blocos(ESCOLA, karaoke=False)[0]
        self.assertEqual({t for _, t in b.cima} | {b.t_baixo}, {.083})

    def test_pedaco_nunca_passa_de_cinco_palavras_nem_fica_com_uma(self):
        txt = "eu quero falar hoje sobre como a escola trata quem aprende diferente"
        c = {"startSec": 0, "endSec": 6, "text": txt}
        bl = self.dv.blocos_da_legenda(self.dv.palavras_da_legenda(c))
        self.assertTrue(all(2 <= len(b) <= 5 for b in bl), bl)
        self.assertEqual(sum(bl, []), list(range(len(txt.split()))))

    def test_texto_editado_nao_usa_tempos_velhos(self):
        c = dict(ESCOLA, text="A escola foi feita")
        ps = self.dv.palavras_da_legenda(c)
        self.assertEqual([p[0] for p in ps], ["A", "escola", "foi", "feita"])
        self.assertEqual(ps[0][1], .083)
        self.assertAlmostEqual(ps[-1][2], 1.163)
        self.assertNotEqual(ps[1][1], .223, "reparte pelo tamanho, não pelos tempos de antes")

    def test_so_palavras_vazias_ficam_em_cima(self):
        self.assertEqual(self.dv.dividir(["e", "a"]), 2)
        self.assertEqual(self.dv.dividir(["trazer", "a"]), 2)
        self.assertEqual(self.dv.dividir(["pensada", "para"]), 2)
        self.assertEqual(self.dv.dividir(["A", "escola", "foi", "pensada", "para"]), 3)


@unittest.skipIf(skia is None, "precisa do skia (motor do preview)")
class Desenho(unittest.TestCase):
    def renderer(self, **cfg):
        from motioncore.captions import CaptionRenderer
        base = {"captionStyle": "duas-vozes", "captions": [ESCOLA, MEDIA, PALESTRA]}
        base.update(cfg)
        return CaptionRenderer(base, 1080, 1920, 30)

    def tinta(self, r, frame):
        s = skia.Surface(1080, 1920)
        cv = s.getCanvas()
        cv.clear(skia.Color4f(0, 0, 0, 0))
        r.draw_frame(cv, frame)
        return s.makeImageSnapshot().toarray()[..., 3]

    def test_nada_fica_fora_da_faixa(self):
        # o overlay so transporta a faixa: tinta fora dela some no render
        r = self.renderer()
        y0, y1 = r.band()
        for f in range(0, int(7.8 * 30), 2):
            a = self.tinta(r, f)
            self.assertEqual(int(a[:y0].max(initial=0)), 0, f"quadro {f} vaza por cima")
            self.assertEqual(int(a[y1:].max(initial=0)), 0, f"quadro {f} vaza por baixo")

    def test_assinatura_igual_e_quadro_igual(self):
        r = self.renderer()
        ant = None
        for f in range(0, int(7.8 * 30)):
            sig = r.signature(f)
            if sig == ant:
                self.assertTrue((self.tinta(r, f) == self.tinta(r, f - 1)).all(), f"quadro {f}")
            ant = sig

    def test_pe_da_linha_de_cima_onde_o_reel_poe(self):
        r = self.renderer()
        a = self.tinta(r, round(1.1 * 30))     # "A escola foi / pensada" inteiro
        linhas = [y for y in range(1150, 1300) if (a[y] > 200).sum() > 30]
        self.assertTrue(linhas)
        self.assertLessEqual(abs(max(y for y in linhas if y < 1262) - 1254), 2)

    def test_estilo_sem_legenda_dele_nao_monta_nada(self):
        from motioncore.captions import CaptionRenderer
        r = CaptionRenderer({"captionStyle": "words", "captions": [ESCOLA]}, 1080, 1920, 30)
        self.assertIsNone(r._dv)

    def test_legenda_com_sub_estilo_no_meio_de_outro_estilo(self):
        from motioncore.captions import CaptionRenderer
        r = CaptionRenderer({"captionStyle": "words",
                             "captions": [ESCOLA, dict(MEDIA, subStyle="duas-vozes")]}, 1080, 1920, 30)
        self.assertEqual(r.signature(round(5.3 * 30))[0], "dv")
        self.assertNotEqual(r.signature(round(1.0 * 30))[0][:2], "dv")


if __name__ == "__main__":
    unittest.main()
