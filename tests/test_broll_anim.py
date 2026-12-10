"""B-roll com keyframes e degradê: preview e render fazem a mesma conta.

- as poses e a máscara do `KlipeBrollAnim` (public/klipe_player.js) batem com
  as de motioncore/broll_anim.py;
- o b-roll assado cai na posição e com o alpha que a pose e a máscara dizem;
- o grafo do render compõe o assado como um b-roll `alpha` comum.
"""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np

from forge_render import FFMPEG_EXTERNAL, build_video_filter_graph
from motioncore import broll_anim

RAIZ = Path(__file__).resolve().parents[1]

CASOS = [
    {"posX": 10, "posY": -20, "scale": 1.2},
    {"keyframes": {"posY": [[0, -980, "outSine"], [0.58, 0]]}},
    {"keyframes": {"posY": [[0.58, 0], [0, -980, "outSine"]]}},          # fora de ordem
    {"keyframes": {"posX": [[0, -100, "outBack"], [0.5, 50, "inOutExpo"], [1, 0]],
                   "scale": [[0, 1, "linear"], [2, 1.1]]}},
    {"keyframes": {"posY": [[0, 0, "naoExiste"], [1, 100]]}},             # easing desconhecido = suave
    {"keyframes": {"posY": [[0, 0, [0.22, 1, 0.36, 1]], [1, 300]]}},      # bezier
    {"keyframes": {"posY": [[0, 0], [1, 300]]}, "posY": 77},              # sem easing = suave
    {"keyframes": {"scale": [[0.3, 2]]}, "scale": 1},                     # um só = valor fixo
    {"mask": {"edge": "bottom", "from": 0.31, "to": 0.47}},
    {"mask": {"edge": "top", "from": 0.7, "to": 0.2}},                    # invertido
    {"mask": {"edge": "none", "from": 0.1, "to": 0.2}},
    {"mask": {"edge": "bottom", "from": 0.5, "to": 0.5}},                 # faixa nula
]
TEMPOS = [-0.5, 0, 0.1, 0.29, 0.5, 0.58, 0.75, 1, 1.5, 3]


def poses_do_player():
    js = """
const fs = require('fs'), vm = require('vm');
const scope = {window: {}};
vm.runInNewContext(fs.readFileSync(process.argv[1], 'utf8'), scope);
const BA = scope.window.KlipeBrollAnim;
const casos = JSON.parse(process.argv[2]), tempos = JSON.parse(process.argv[3]);
console.log(JSON.stringify(casos.map(b => ({
  poses: tempos.map(t => BA.pose(b, t)), mascara: BA.mascara(b), animado: BA.animado(b)}))));
"""
    r = subprocess.run(["node", "-e", js, str(RAIZ / "public" / "klipe_player.js"),
                        json.dumps(CASOS), json.dumps(TEMPOS)], capture_output=True, text=True, timeout=30)
    if r.returncode:
        raise AssertionError(r.stderr)
    return json.loads(r.stdout)


@unittest.skipUnless(shutil.which("node"), "precisa do node")
class ParidadeTests(unittest.TestCase):
    def test_pose_e_mascara_iguais_no_player_e_no_render(self):
        for caso, js in zip(CASOS, poses_do_player()):
            for t, pj in zip(TEMPOS, js["poses"]):
                pp = broll_anim.pose(caso, t)
                for k in ("posX", "posY", "scale"):
                    self.assertAlmostEqual(pp[k], pj[k], places=9, msg=f"{caso} t={t} {k}")
            for a, b in zip(broll_anim.mascara(caso), js["mascara"]):
                self.assertAlmostEqual(a, b, places=9, msg=f"mascara {caso}")
            self.assertEqual(broll_anim.animado(caso), js["animado"], caso)

    def test_desce_do_topo_freia_no_fim(self):
        b = CASOS[1]
        self.assertEqual(broll_anim.pose(b, 0)["posY"], -980)
        self.assertAlmostEqual(broll_anim.pose(b, 0.29)["posY"], -980 * (1 - np.sin(np.pi / 4)), places=6)
        self.assertEqual(broll_anim.pose(b, 2)["posY"], 0)


class AssadoTests(unittest.TestCase):
    W, H, FPS = 64, 128, 10

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        # fonte branca opaca, 2 s
        self.src = self.tmp / "branco.mp4"
        subprocess.run([FFMPEG_EXTERNAL, "-v", "error", "-y", "-f", "lavfi", "-i",
                        f"color=white:s={self.W}x{self.H}:r={self.FPS}:d=2",
                        "-pix_fmt", "yuv420p", str(self.src)], check=True)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def quadros(self, arq, w, h):
        raw = subprocess.run([FFMPEG_EXTERNAL, "-v", "error", "-i", str(arq), "-f", "rawvideo",
                              "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
        return np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)

    def test_assado_segue_pose_e_mascara(self):
        b = {"id": "t", "src": "branco.mp4", "startSec": 0, "endSec": 1,
             "keyframes": {"posY": [[0, -64, "linear"], [0.5, 0]]},
             "mask": {"edge": "bottom", "from": 0.25, "to": 0.75}}
        arq = broll_anim.assar(b, self.src, self.W, self.H, self.FPS, self.tmp / "cache",
                               FFMPEG_EXTERNAL, log=lambda *_: None)
        q = self.quadros(arq, 2 * self.W, self.H)
        self.assertGreaterEqual(len(q), 10)
        alfa = q[..., self.W:, 0].astype(float) / 255
        esperado = broll_anim.fator_mascara(b, self.H)
        # quadro 5 (0,5 s): a camada assentou; o alpha por linha é a máscara
        self.assertLess(np.abs(alfa[5, :, self.W // 2] - esperado).max(), 0.03)
        # quadro 0: subiu 64 px, então a linha 0 tem o alpha da linha 64 da camada
        self.assertLess(np.abs(alfa[0, :self.H - 64, 5] - esperado[64:]).max(), 0.03)
        self.assertLess(alfa[0, self.H - 64:, 5].max(), 0.03)
        # o cache devolve o mesmo arquivo sem regravar
        self.assertEqual(broll_anim.assar(b, self.src, self.W, self.H, self.FPS, self.tmp / "cache",
                                          FFMPEG_EXTERNAL, log=lambda *_: None), arq)

    def test_render_compoe_o_assado(self):
        b = {"id": "t", "src": "branco.mp4", "startSec": 0.5, "endSec": 1.5,
             "mask": {"edge": "bottom", "from": 0.25, "to": 0.5}}
        cfg = dict(width=self.W, height=self.H, fps=self.FPS, videoDuration=2, titles=[], brolls=[b])
        novo = broll_anim.assar_animados(cfg, self.tmp, self.tmp / "cache", FFMPEG_EXTERNAL,
                                         log=lambda *_: None)
        nb = novo["brolls"][0]
        self.assertTrue(nb["alpha"])
        self.assertNotIn("mask", nb)
        self.assertIn("mask", cfg["brolls"][0])           # o cfg original fica intacto
        graph = build_video_filter_graph(novo, 1, None, skip_titles=True)
        proc = subprocess.run([FFMPEG_EXTERNAL, "-v", "error",
                               "-f", "lavfi", "-i", f"color=black:s={self.W}x{self.H}:r={self.FPS}:d=2",
                               "-itsoffset", str(nb["startSec"]), "-i", nb["src"],
                               "-filter_complex", graph, "-map", "[vout]", "-frames:v", "20",
                               "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], capture_output=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        q = np.frombuffer(proc.stdout, np.uint8).reshape(-1, self.H, self.W, 3)
        self.assertLess(q[2].max(), 10)                    # antes do clipe: só a base preta
        meio = q[10]
        self.assertGreater(meio[10, 32, 0], 240)          # em cima: b-roll branco inteiro
        self.assertLess(meio[100, 32, 0], 10)             # embaixo: some no degradê
        self.assertTrue(100 < meio[48, 32, 0] < 160)      # no meio da transição


if __name__ == "__main__":
    unittest.main()
