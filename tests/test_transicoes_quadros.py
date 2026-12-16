import subprocess
import unittest
from forge_render import build_video_filter_graph, FFMPEG_EXTERNAL


class TransitionTests(unittest.TestCase):
    def test_end_is_exclusive_on_real_ffmpeg_frames(self):
        for layer in ('broll', 'title', 'transformed'):
            with self.subTest(layer=layer):
                support = layer == 'broll'
                options = {'scale': 1} if layer == 'transformed' else {}
                brolls = [{'src': 'b.mp4', 'startSec': 0, 'endSec': .5}] if support else []
                cfg = dict(width=64, height=64, fps=4, videoDuration=1, titles=[], brolls=brolls)
                graph = build_video_filter_graph(cfg, len(brolls), None, skip_titles=support,
                    titles_indiv=[] if support else [(1, 0, .5, options)])
                data = subprocess.check_output([FFMPEG_EXTERNAL,'-v','error','-filter_complex_threads','1',
                    '-f','lavfi','-i','color=red:s=64x64:r=4:d=1',
                    '-f','lavfi','-i','color=blue:s=64x64:r=4:d=1',
                    '-filter_complex',graph,'-map','[vout]','-pix_fmt','rgb24',
                    '-f','rawvideo','pipe:1'],timeout=30)
                self.assertEqual(len(data),4*64*64*3)
                self.assertEqual([data[i]>data[i+2] for i in range(0,len(data),64*64*3)],
                                 [False,False,True,True])
