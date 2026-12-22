import unittest,tempfile,subprocess
from pathlib import Path
import numpy as np
import multi_camera as mc
from klipe_loudness import analyze,measure,ffmpeg

class Workflow(unittest.TestCase):
    def test_silent_middle(self):
        rng=np.random.default_rng(123)
        a=rng.integers(-2000,2000,size=mc.RATE*240,dtype=np.int16)
        a[mc.RATE*60:mc.RATE*180]=0
        b=np.pad(a,(1000,0))
        self.assertAlmostEqual(mc.sync(a,b)['offset'],.25,places=3)

    def test_peak_and_silence(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            def gen(f,name):
                path=p/name
                subprocess.run([str(ffmpeg()),'-nostdin','-v','error','-f','lavfi','-i',f,'-t','4',str(path)],check=True)
                return path
            src=gen('sine=frequency=400:sample_rate=48000','tone.wav')
            report=analyze(src,p,True)
            self.assertAlmostEqual(report['output']['lufs'],-16,delta=.3)
            self.assertLessEqual(report['output']['dbtp'],-1.45)
            self.assertIsNone(measure(gen('anullsrc','silence.wav'))['gain'])
