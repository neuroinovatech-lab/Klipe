import unittest
import numpy as np
from klipe_temporal import Temporal
from motioncore.fusion import draw_fusion
import skia

class TestGpu(unittest.TestCase):
    def test_noise_motion_and_cut(self):
        proc=Temporal(320,180,.8)
        try:
            rng=np.random.default_rng(41)
            bg=lambda:rng.integers(395,406,(360,320),dtype=np.uint16)
            for _ in range(8):
                a=bg()
                out=np.frombuffer(proc.frame(a.tobytes()),'<u2').reshape(a.shape)
            self.assertLess(out.std(),a.std()*.85)
            a[50:85,30:60]=660
            out=np.frombuffer(proc.frame(a.tobytes()),'<u2').reshape(a.shape)
            self.assertTrue((out[50:85,30:60]==660).all())
            cut=(a+250).tobytes()
            self.assertEqual(proc.frame(cut),cut)
        finally:
            proc.close()

    def test_mask_angle(self):
        s=skia.Surface(100,100)
        canvas=s.getCanvas()
        g={'links':{'out':'mask','mask':'layer'},'shape':'rect','values':{'mw':60,'mh':10},'keys':{'mAngle':[[0,0],[1,90]]}}
        for t in (0,1):
            canvas.clear(0)
            draw_fusion(canvas,g,t,100,100,lambda:canvas.drawPaint(skia.Paint(Color=skia.ColorWHITE)))
            pix=np.asarray(s.makeImageSnapshot())
            self.assertEqual(pix[70,50,3],255*t)
            self.assertEqual(pix[50,70,3],255*(1-t))
