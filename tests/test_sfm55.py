import unittest
import cv2 as cv
import numpy as np
from klipe_sfm import solve,run

class CameraLonga(unittest.TestCase):
    def test_camera_movel(self):
        cv.setRNGSeed(12)
        X=np.random.default_rng(17).uniform([-1.6,-.95,4],[1.6,.95,9],(210,3))
        K=np.array([[1008.,0,480],[0,1008.,270],[0,0,1.]])
        tracks=np.array([cv.projectPoints(X,np.array([.04,-.08,.03])*t,np.array([-.48,.07,.22])*t,K,None)[0].reshape(-1,2) for t in np.linspace(0,1,480)])
        r=solve(tracks,(960,540),1920,1080,24,[.5,.5])
        self.assertEqual(r['frames'],480)
        self.assertEqual(r['gaps'],0)
        self.assertLess(r['errorPx'],.1)
        self.assertLessEqual(len(r['keys']['scale']),80)
        self.assertAlmostEqual(r['keys']['scale'][-1][0],479/24,places=5)
        with self.assertRaises(ValueError):run({'fps':60,'seconds':40})
