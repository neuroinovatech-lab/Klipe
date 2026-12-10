"""AutoEdit e track de corte: as contas que decidem o que sai do video.

Nao carrega Whisper nem chama ffmpeg: palavras e audio sao montados aqui,
com os numeros do ensaio de 2026-12-07 (um reel de 16 s com uma frase dita
duas vezes e duas pausas).

    python -m unittest discover -s tests -p "test_autoedit.py"
"""
from pathlib import Path
import json
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

try:
    import numpy as np
except ImportError:      # pragma: no cover
    np = None


def w(a, b, t):
    return {"start": a, "end": b, "text": t}


@unittest.skipIf(np is None, "precisa de numpy")
class Repeticoes(unittest.TestCase):
    def setUp(self):
        import autoedit
        self.ae = autoedit

    def test_tentativa_refeita_sai_inteira_e_fica_a_ultima(self):
        ws = [w(0, .14, "A"), w(.14, .4, "escola"), w(.4, .6, "foi"), w(.6, 1.04, "pensada"),
              w(2.05, 2.19, "A"), w(2.19, 2.43, "escola"), w(2.43, 2.67, "foi"), w(2.67, 3.13, "pensada"),
              w(3.13, 3.24, "pra"), w(3.24, 3.36, "a"), w(3.36, 3.6, "média,")]
        m = self.ae.repeticoes(ws)
        self.assertEqual(len(m), 1)
        self.assertEqual(m[0]["startSec"], 0.0)
        self.assertEqual(m[0]["endSec"], 1.97)          # 80 ms antes da segunda tentativa
        self.assertEqual(m[0]["tipo"], "repeticao")
        self.assertEqual(m[0]["info"], "A escola foi pensada")

    def test_tentativa_abandonada_no_meio_da_palavra(self):
        ws = [w(0, .3, "eu"), w(.3, .5, "vou"), w(.5, .8, "te"), w(.8, 1.0, "mos-"),
              w(1.6, 1.8, "eu"), w(1.8, 2.0, "vou"), w(2.0, 2.2, "te"), w(2.2, 2.6, "mostrar")]
        m = self.ae.repeticoes(ws)
        self.assertEqual([(x["startSec"], x["endSec"]) for x in m], [(0.0, 1.52)])

    def test_repeticao_retorica_de_duas_palavras_fica(self):
        ws = [w(0, .3, "eu"), w(.3, .6, "quero"), w(.6, 1.0, "paz,"),
              w(1.5, 1.8, "eu"), w(1.8, 2.1, "quero"), w(2.1, 2.6, "amor")]
        self.assertEqual(self.ae.repeticoes(ws), [])

    def test_sem_pausa_antes_nao_e_tentativa(self):
        ws = [w(0, .2, "muito"), w(.2, .4, "bem"), w(.4, .6, "feito"),
              w(.62, .8, "muito"), w(.8, 1.0, "bem"), w(1.0, 1.2, "feito")]
        self.assertEqual(self.ae.repeticoes(ws), [])

    def test_juntar_une_sobrepostas_e_renumera(self):
        out = self.ae.juntar([{"startSec": 5, "endSec": 6}],
                             [{"startSec": 5.9, "endSec": 7, "tipo": "repeticao", "info": "x"},
                              {"startSec": 1, "endSec": 2, "tipo": "pausa", "info": "1s"}])
        self.assertEqual([(m["id"], m["startSec"], m["endSec"], m["tipo"]) for m in out],
                         [("cut000", 1, 2, "pausa"), ("cut001", 5, 7, "repeticao")])


@unittest.skipIf(np is None, "precisa de numpy")
class Pausas(unittest.TestCase):
    """A marca de pausa nao pode passar por cima de som, mesmo sem palavra."""

    def audio(self, falas, dur=12.0, sr=16000):
        a = np.zeros(int(dur * sr), dtype=np.int32)
        for ini, fim in falas:
            a[int(ini * sr):int(fim * sr)] = 16000      # ~ -6 dB
        return a, sr

    def test_fala_que_o_whisper_pulou_nao_e_cortada(self):
        import cortes_track as ct
        # som de 0-5,3 e de 6,66-8,4; o Whisper so viu palavra de novo em 7,46
        a, sr = self.audio([(0, 5.3), (6.66, 8.4), (9.3, 11)])
        m = ct.pausas([(4.98, 5.32), (7.46, 8.06), (8.06, 8.32), (9.37, 9.91)], a, sr, 12.0)
        self.assertTrue(m, "a pausa de verdade (5,4-6,6) continua sendo cortada")
        self.assertLessEqual(m[0]["endSec"], 6.66 - 0.15, m[0])
        self.assertGreaterEqual(m[0]["startSec"], 5.3, m[0])

    def test_pausa_limpa_igual_a_antes(self):
        import cortes_track as ct
        a, sr = self.audio([(0, 5.3), (7.46, 8.4), (9.3, 11)])
        m = ct.pausas([(4.98, 5.32), (7.46, 8.06), (8.06, 8.32), (9.37, 9.91)], a, sr, 12.0)
        # os mesmos numeros que a regra de antes da trava dava (conferido com
        # o cortes_track.py do commit 82ba526 lado a lado, 2026-12-07)
        self.assertEqual([(x["startSec"], x["endSec"]) for x in m], [(5.633, 7.267), (8.633, 9.067)])


@unittest.skipIf(np is None, "precisa de numpy")
class LegendasDoCorte(unittest.TestCase):
    def setUp(self):
        import cortes_track as ct
        self.ct = ct
        self.dir = tempfile.mkdtemp()

    def gravar(self, segs):
        (Path(self.dir) / "transcription.json").write_text(json.dumps(segs), encoding="utf-8")

    def test_frase_que_comeca_no_corte_fica_com_o_que_sobrou(self):
        self.gravar([{"start": 0, "end": 3.6, "text": "A escola A escola foi",
                      "words": [w(0, .2, "A"), w(.2, .6, "escola"), w(2.05, 2.2, "A"),
                                w(2.2, 2.6, "escola"), w(2.6, 3.0, "foi")]}])
        caps = self.ct.legendas_da_transcricao(self.dir, [(1.967, 10.0)])
        self.assertEqual(len(caps), 1)
        self.assertEqual(caps[0]["text"], "A escola foi")
        self.assertEqual(caps[0]["startSec"], 0.083)

    def test_frase_inteira_sai_igual_ao_trecho(self):
        self.gravar([{"start": 1.0, "end": 2.5, "text": " Bom dia, gente.",
                      "words": [w(1.1, 1.4, "Bom"), w(1.4, 1.8, "dia,"), w(1.8, 2.4, "gente.")]}])
        caps = self.ct.legendas_da_transcricao(self.dir, [(0.0, 10.0)])
        self.assertEqual((caps[0]["startSec"], caps[0]["endSec"], caps[0]["text"]), (1.0, 2.5, " Bom dia, gente."))

    def test_sem_transcricao_nao_inventa(self):
        self.assertEqual(self.ct.legendas_da_transcricao(self.dir, [(0, 5)]), [])

    def test_original_de_respeita_a_extensao(self):
        self.assertEqual(self.ct.original_de("a/video.mov"), "a/video_PRE_CORTES.mov")
        self.assertEqual(self.ct.original_de("a/video.mp4"), "a/video_PRE_CORTES.mp4")



try:
    import skia  # noqa: F401
except ImportError:      # pragma: no cover
    skia = None


@unittest.skipIf(skia is None, "precisa do skia (motor do preview)")
class ConfigDoPreview(unittest.TestCase):
    """A legenda do preview le o config do projeto da aba, nao o global."""

    def setUp(self):
        from motioncore import preview_server as ps
        self.ps = ps
        self.proj = ROOT / "public" / "projects" / "_teste_config_preview"
        self.proj.mkdir(parents=True, exist_ok=True)
        (self.proj / "edit_config.json").write_text(json.dumps({"videoDuration": 12.8, "width": 1080}), encoding="utf-8")

    def tearDown(self):
        import shutil
        shutil.rmtree(self.proj, ignore_errors=True)

    def test_usa_o_do_projeto(self):
        cfg = self.ps._config_base({"_config": str(self.proj / "edit_config.json")})
        self.assertEqual((cfg["videoDuration"], cfg["width"]), (12.8, 1080))

    def test_sem_caminho_ou_fora_de_public_cai_no_global(self):
        glob = json.loads((ROOT / "public" / "edit_config.json").read_text(encoding="utf-8"))
        self.assertEqual(self.ps._config_base({}), glob)
        fora = Path(tempfile.mkdtemp()) / "edit_config.json"
        fora.write_text('{"videoDuration": 99}', encoding="utf-8")
        self.assertEqual(self.ps._config_base({"_config": str(fora)}), glob)
        outro = self.proj / "segredo.json"
        outro.write_text('{"videoDuration": 99}', encoding="utf-8")
        self.assertEqual(self.ps._config_base({"_config": str(outro)}), glob)


if __name__ == "__main__":
    unittest.main()
