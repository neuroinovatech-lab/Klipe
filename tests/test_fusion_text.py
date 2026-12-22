import unittest
import numpy as np
from motioncore.scene import Title, TitleRenderer

class TextMotion(unittest.TestCase):
    def test_frames(self):
        for w,h in [(540,960),(960,540)]:
            for mode in ['wave','stamp','rise']:
                for text in ['Ação','INCLUSÃO | é participação','O que é preciso fazer para que todos participem da aula?']:
                    t=Title(0,2,text,'lower3rd',fusion={'typeIn':mode,'links':{'out':'layer'}})
                    r=TitleRenderer(t,w,h,24)
                    def frame(i):
                        return r.render_still(i).toarray()[:,:,3]
                    full=frame(30)
                    self.assertGreater(full.sum(),30000)
                    self.assertTrue(np.array_equal(full,frame(22)))
                    self.assertLess(frame(4).sum(),full.sum())
                    self.assertLess(frame(47).sum(),full.sum())
                    self.assertFalse(full[:,[0,-1]].any())
                    self.assertTrue(np.array_equal(full,frame(30)))
