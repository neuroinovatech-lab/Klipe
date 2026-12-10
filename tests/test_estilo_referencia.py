"""Medidor do "copiar o estilo de um vídeo" (tools/estilo_referencia.py).

Um vídeo sintético com o que o medidor precisa achar: um corte que só
aproxima o mesmo plano (1,3x), um corte para outra imagem e um flash de luz.
E o som: uma pancada grave por cima de um tom (que não é pancada).

    python -m unittest discover -s tests -p "test_estilo_referencia.py"
"""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

import estilo_referencia as er  # noqa: E402

W, H, FPS = 180, 320, 30


def cena(semente):
    """Imagem com bastante forma (o medidor compara quadros pela forma)."""
    rng = np.random.default_rng(semente)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    img = np.zeros((H, W, 3), np.float32)
    for _ in range(14):
        cx, cy, r = rng.uniform(0, W), rng.uniform(0, H), rng.uniform(12, 60)
        cor = rng.uniform(30, 230, 3)
        m = ((x - cx) ** 2 + (y - cy) ** 2) < r * r
        img[m] = cor
    img += (x / W * 40)[..., None]
    return np.clip(img, 0, 255)


def aproximar(img, s, oy):
    return er._escalar(img, s, oy)


class Medidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = Path(tempfile.mkdtemp(prefix="klipe-estilo-"))
        a, c = cena(1), cena(2)
        b = aproximar(a, 1.3, 0.3)
        quadros = []
        for i in range(FPS * 9):
            t = i / FPS
            img = a if t < 3 else b if t < 6 else c
            if 7.5 <= t < 7.7:      # flash: a luz por cima, e volta
                img = np.clip(img * 0.3 + 235, 0, 255)
            quadros.append(img.astype(np.uint8))
        # som: tom de 220 Hz o tempo todo, e uma pancada de 50 Hz em 4,0 s
        sr = 16000
        t = np.arange(int(9 * sr)) / sr
        som = 0.08 * np.sin(2 * np.pi * 220 * t)
        k = (t >= 4.0) & (t < 4.35)
        som[k] += 0.9 * np.sin(2 * np.pi * 50 * t[k]) * np.exp(-(t[k] - 4.0) * 6)
        wav = cls.dir / "som.raw"
        wav.write_bytes((np.clip(som, -1, 1) * 32767).astype(np.int16).tobytes())
        cls.video = cls.dir / "ref.mp4"
        p = subprocess.run([er.FF, "-v", "error", "-y",
                            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                            "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", str(wav),
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-c:a", "aac", "-shortest",
                            str(cls.video)], input=b"".join(q.tobytes() for q in quadros), capture_output=True)
        if p.returncode:
            raise RuntimeError(p.stderr.decode(errors="replace"))
        cls.m = er.medir(str(cls.video), str(cls.dir / "saida"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def test_cortes_aproximacao_e_troca(self):
        planos = self.m["planos"]
        self.assertEqual([round(p["ini"]) for p in planos], [0, 3, 6, 8])
        self.assertEqual(planos[1]["entrada"], "corte")
        self.assertEqual(planos[1]["relacao"], "aproxima")
        self.assertAlmostEqual(planos[1]["escala"], 1.3, delta=0.05)
        self.assertEqual(planos[2]["relacao"], "troca")
        self.assertEqual(planos[3]["entrada"], "flash")
        self.assertEqual(self.m["ritmo"]["aproximacoes"], 1)
        self.assertEqual(self.m["ritmo"]["trocas"], 1)

    def test_flash(self):
        self.assertEqual(len(self.m["flashes"]), 1)
        self.assertAlmostEqual(self.m["flashes"][0]["ini"], 7.4, delta=0.2)

    def test_som(self):
        self.assertTrue(self.m["som"]["tem"])
        self.assertEqual(self.m["som"]["pancadas"], [4.0])

    def test_folhas_para_o_claude(self):
        pasta = self.dir / "saida"
        for nome in self.m["folhas"]:
            self.assertTrue((pasta / nome).stat().st_size > 1000, nome)
        self.assertTrue((pasta / "medidas.json").exists())
        self.assertEqual(self.m["largura"], W)
        self.assertAlmostEqual(self.m["duracao"], 9, delta=0.1)


if __name__ == "__main__":
    unittest.main()
