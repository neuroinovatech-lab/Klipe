import unittest
import numpy as np
import cv2 as cv
from klipe_sfm import solve

class Camera3D(unittest.TestCase):
    def setUp(self):
        rng=np.random.default_rng(17)
        self.X=rng.uniform([-1.6,-.95,4],[1.6,.95,9],(420,3))
        self.K=np.array([[1008.,0,480],[0,1008.,270],[0,0,1.]])
    def tracks(self,t):
        return np.array([cv.projectPoints(self.X,np.array([.04,-.08,.03])*a,t*a,self.K,None)[0].reshape(-1,2) for a in np.linspace(0,1,40)])
    def estimate(self,b):
        cv.setRNGSeed(12)
        return solve(b,(960,540),1920,1080,24,[.5,.5])
    def test_rotation_translation(self):
        r=self.estimate(self.tracks(np.array([-.48,.07,.22])))
        self.assertEqual(r['gaps'],0)
        self.assertGreater(r['points'],300)
        self.assertLess(r['errorPx'],.1)
        k=r['keys']
        self.assertLess(k['posX'][-1][1],-185)
        self.assertLess(k['scale'][-1][1],1)
        self.assertAlmostEqual(abs(k['camYaw'][-1][1]),4.58,delta=.25)
        self.assertAlmostEqual(k['posY'][0][1],0,delta=.2)
    def test_pan_without_translation(self):
        with self.assertRaises(ValueError):self.estimate(self.tracks(np.zeros(3)))
    def test_plane(self):
        self.X[:,2]=5.
        with self.assertRaises(ValueError):self.estimate(self.tracks(np.array([-.5,.08,.2])))
    def test_cut(self):
        b=self.tracks(np.array([-.48,.07,.22]))
        b[15:19]=np.random.default_rng(14).random(b[15:19].shape)*500
        with self.assertRaises(ValueError):self.estimate(b)
if __name__=='__main__':unittest.main()
