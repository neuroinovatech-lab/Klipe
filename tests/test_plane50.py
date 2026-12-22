import unittest
from types import SimpleNamespace
import numpy as np
import skia,cv2 as cv
from multi_camera import plane_keys
from motioncore.modelos_glb import draw

class TestPlane(unittest.TestCase):
    def test_pose(self):
        w,h=1920,1080
        K=np.array([[2112.,0,w/2],[0,2112.,h/2],[0,0,1]])
        rect=np.float64([[-1.6,-1,0],[1.6,-1,0],[1.6,1,0],[-1.6,1,0]])
        poses=[]
        for i in range(101):
            pix=cv.projectPoints(rect,np.float64([0,-.35,0]),np.float64([i*.005,.1,8]),K,None)[0].reshape(4,2)
            poses.append({'p':(pix/[w,h]).tolist()})
        k=plane_keys(poses,w,h,25)
        self.assertEqual(len(k['posX']),80)
        self.assertAlmostEqual(k['posX'][-1][1],132,places=2)
        self.assertAlmostEqual(k['camYaw'][0][1],20.05,places=1)
        self.assertAlmostEqual(k['posY'][0][1],-26.4,places=1)

    def test_glb_lens(self):
        def render(aperture):
            surf=skia.Surface(800,800)
            c=surf.getCanvas()
            c.clear(0);c.translate(400,400)
            t=SimpleNamespace(opcoes={'klipeVolume':{'model':'camera'}},text='',fusion={'values':{'camFocus':.85,'camAperture':aperture}},_proxy=True)
            draw(c,t,1,'f4ab57',800,800)
            return np.asarray(surf.makeImageSnapshot()).copy()
        a,b,c=render(0),render(.85),render(0)
        self.assertGreater(a[:,:,3].sum(),1000)
        self.assertGreater(np.abs(a.astype('f')-b).sum(),10000)
        np.testing.assert_array_equal(a,c)
