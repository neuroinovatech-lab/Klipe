"""Som local: a sintese de efeitos e a automacao do drop, medidas em numero.

Nao carrega modelo nenhum: o que se testa aqui e o que o Klipe faz por conta
propria em volta do ACE-Step e do Qwen3-TTS. Precisa de numpy (e scipy para o
drop), que o ambiente do editor ja tem.

    python -m unittest discover -s tests -p "test_som_local.py"
"""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

try:
    import numpy as np
except ImportError:      # pragma: no cover
    np = None
try:
    import scipy  # noqa: F401
except ImportError:      # pragma: no cover
    scipy = None


@unittest.skipIf(np is None, 'numpy ausente')
class SinteseTests(unittest.TestCase):
    def test_toda_receita_sai_finita_no_tamanho_pedido_e_com_som(self):
        import sintetizar_sfx as s
        for nome in s.RECEITAS:
            with self.subTest(nome=nome):
                x = s.sintetizar(nome, duracao=1.5, semente=3)
                self.assertTrue(np.isfinite(x).all())
                self.assertAlmostEqual(len(x) / 48000, 1.5, delta=0.01)
                self.assertGreater(float(np.abs(x).max()), 0, 'saiu mudo')

    def test_mesma_semente_mesmo_som_outra_semente_outro_som(self):
        import sintetizar_sfx as s
        a, b, c = (s.sintetizar('whoosh', semente=k) for k in (7, 7, 8))
        self.assertTrue(np.array_equal(a, b))
        self.assertFalse(np.array_equal(a, c))

    def test_cli_grava_wav_48k_estereo_com_a_duracao_pedida(self):
        with tempfile.TemporaryDirectory() as d:
            saida = Path(d) / 'riser.wav'
            r = subprocess.run([sys.executable, str(ROOT / 'tools' / 'sintetizar_sfx.py'), 'riser',
                                '--saida', str(saida), '--duracao', '2.2', '--json'],
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            with wave.open(str(saida)) as w:
                self.assertEqual((w.getframerate(), w.getnchannels(), w.getsampwidth()), (48000, 2, 2))
                self.assertAlmostEqual(w.getnframes() / 48000, 2.2, delta=0.01)
                quadros = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2')
            # o arquivo sai normalizado (~-1 dBFS): nem clipado, nem baixo demais
            self.assertAlmostEqual(np.abs(quadros).max() / 32767, 0.89, delta=0.01)


@unittest.skipIf(np is None or scipy is None, 'numpy/scipy ausentes')
class DropTests(unittest.TestCase):
    """Musica falsa: grave de 60 Hz + agudo de 5 kHz constantes. Depois da
    automacao, o grave tem que SUMIR na subida e VOLTAR no drop."""
    SR = 48000

    def musica(self, segundos=20.0):
        t = np.arange(int(segundos * self.SR)) / self.SR
        m = 0.5 * np.sin(2 * np.pi * 60 * t) + 0.2 * np.sin(2 * np.pi * 5000 * t)
        return np.stack([m, m], axis=1).astype(np.float32)

    def test_grave_some_na_subida_e_volta_no_drop(self):
        import gerar_musica as g
        x = g.montar_drop(self.musica(), self.SR, drop=12.0)
        salto = g.medir_salto(x, self.SR, 12.0)
        self.assertGreater(salto['grave_db'], 12, salto)
        self.assertGreater(salto['total_db'], 3, salto)
        # depois do drop, nada mexe
        orig = self.musica()
        self.assertTrue(np.allclose(x[int(12.05 * self.SR):], orig[int(12.05 * self.SR):]))

    def test_respiro_quase_mudo_logo_antes_do_drop(self):
        import gerar_musica as g
        x = g.montar_drop(self.musica(), self.SR, drop=12.0)
        trecho = x[int(11.85 * self.SR):int(11.99 * self.SR)]
        self.assertLess(20 * np.log10(np.abs(trecho).max() + 1e-9), -25)

    def test_corte_no_tamanho_pedido_com_fade_e_pico_em_menos_1_dbfs(self):
        import gerar_musica as g
        x = g.cortar_com_fade(self.musica(26.0), self.SR, 20.0)
        self.assertEqual(len(x), 20 * self.SR)
        self.assertAlmostEqual(20 * np.log10(np.abs(x).max()), -1.0, places=2)
        self.assertLess(float(np.abs(x[-10:]).max()), 1e-3)


class NarrarTests(unittest.TestCase):
    def test_frases_divididas_sem_passar_do_limite(self):
        from narrar import dividir
        self.assertEqual(dividir('Uma. Duas?  Tres! Quatro'), ['Uma.', 'Duas?', 'Tres!', 'Quatro'])
        longa = dividir('palavra, ' * 60)
        self.assertTrue(all(len(p) <= 220 for p in longa))
        self.assertEqual(' '.join(longa).replace(' ', ''), ('palavra,' * 60))
        self.assertEqual(dividir('   '), [])


if __name__ == '__main__':
    unittest.main()
