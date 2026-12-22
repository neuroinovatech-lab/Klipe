import unittest
from unittest.mock import patch
import numpy as np
import cv2
from multi_camera import sync,follow,track,RATE

class Multi(unittest.TestCase):
    def test_lag(self):
        rng=np.random.default_rng(2026)
        a=rng.integers(-5000,5000,20*RATE,dtype=np.int16)
        b=np.pad(-a,(1536,0))
        for x,y,lag in [(a,b,1536),(b,a,-1536)]:
            result=sync(x,y)
            self.assertEqual(result['offset'],lag/RATE)
            self.assertEqual(result['driftMs'],0)
        for x in [np.zeros_like(a),rng.permutation(a),a[:50]]:
            with self.assertRaises(ValueError):sync(a,x)

    def test_perspective(self):
        a=np.random.default_rng(4).integers(0,256,(240,320),dtype=np.uint8)
        points=np.float32([[50,40],[245,50],[248,180],[55,164]])
        target=points+np.float32([[2,2],[6,1],[7,4],[3,6]])
        b=cv2.warpPerspective(a,cv2.getPerspectiveTransform(points,target),(320,240))
        b[75:125,80:102]=0
        result=follow(a,b,points)
        self.assertEqual(result[2],'perspective')
        np.testing.assert_allclose(result[0],target,atol=1.2)

    def test_occlusion(self):
        spec=dict(fps=25,start=0,seconds=.48,points=[[.2,.2],[.8,.2],[.8,.8],[.2,.8]])
        ref=np.random.default_rng(42).integers(0,256,(144,256,3),dtype=np.uint8)
        with patch('cv2.VideoCapture') as cap:
            cam=cap.return_value
            cam.get.return_value=25
            for count in [2,9]:
                cam.read.side_effect=[(True, np.zeros_like(ref) if 2<=i<2+count else ref) for i in range(12)]
                if count==2:
                    poses=track('sample',spec)
                    self.assertEqual([i for i,p in enumerate(poses) if p['mode']=='gap'],[2,3])
                else:
                    with self.assertRaisesRegex(ValueError,'perdido'):track('sample',spec)
