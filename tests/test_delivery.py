import unittest,tempfile,sys
from pathlib import Path
import numpy as np
from klipe_delivery import transforms,develop,assets,spatial,CHANNELS,ff,probe,refs
import tifffile

def negative(f):
    image=np.broadcast_to(np.linspace(180,3850,512,dtype=np.uint16),(128,512)).copy()
    matrix=[(412456,357576,180438),(212673,715152,72175),(19334,119192,950304)]
    inv=np.linalg.inv(np.array(matrix)*1e-6)
    tags=[(50706,'B',4,(1,4,0,0)),(50707,'B',4,(1,1,0,0)),(50708,'s',0,'Klipe Test'),
        (33421,'H',2,(2,2)),(33422,'B',4,(0,1,1,2)),(50714,'H',1,64),(50717,'I',1,4095),
        (50721,'2i',9,tuple(v for x in inv.flatten() for v in (round(x*100000),100000))),
        (50728,'2I',3,(1,1,1,1,1,1)),(50778,'H',1,21)]
    tifffile.imwrite(f,image,photometric=32803,metadata=None,extratags=[(*t,False) for t in tags])

class Delivery(unittest.TestCase):
    def test_levels(self):
        from klipe_delivery import preview_levels
        with tempfile.TemporaryDirectory() as d:
            a,b,c=[Path(d)/(x+'.mp4') for x in 'abc']
            ff('-f','lavfi','-i',"nullsrc=s=256x64:r=24,geq=lum=X:cb=128:cr=128",'-t','0.5','-color_range','pc','-c:v','libx264','-crf','12',a)
            self.assertTrue(preview_levels(a,b))
            self.assertFalse(preview_levels(b,c))
            def ramp(f):
                return np.frombuffer(ff('-i',f,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'),np.uint8).astype(float)
            self.assertLess(np.mean(np.abs(ramp(a)-ramp(b))),2)

    def test_raw(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            f=root/'ramp.dng'
            negative(f)
            h,w=develop(f,root)
            for name in ('ACEScg','Rec709','Rec2100-PQ'):
                data=tifffile.imread(root/(name+'.tif'))
                self.assertEqual(data.shape,(h,w,3))
                self.assertEqual(data.dtype,np.float32 if name=='ACEScg' else np.uint16)
                self.assertTrue(np.isfinite(data).all())
                self.assertGreater(len(np.unique(data[h//2,:,0])),256)

    def test_chart(self):
        src,view,pq=transforms()
        chart=np.vstack([np.linspace(.03,.91,96)[:,None]*np.ones(3),[.78,.55,.43],[.38,.25,.19]]).astype('f')
        linear=chart.copy()
        src.applyRGB(linear)
        back=linear.copy()
        view.applyRGB(back)
        np.testing.assert_allclose(back,chart,atol=.02)
        pq.applyRGB(linear)
        self.assertTrue(np.all(np.diff(linear[:96,0])>0))
        self.assertTrue(np.all((linear>=0)&(linear<1)))
        self.assertTrue(np.all(np.diff(linear[-2:],axis=1)<0))

    def test_channels(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            a,b=root/'base.wav',root/'tone.wav'
            ff('-f','lavfi','-i','anullsrc=cl=stereo:r=48000','-t','0.4',a)
            ff('-f','lavfi','-i','sine=frequency=80:sample_rate=48000:duration=0.4',b)
            for i,ch in enumerate(CHANNELS):
                file=root/(ch+'.wav')
                spatial(a,file,False,b,ch)
                signal=np.frombuffer(ff('-i',file,'-f','f32le','pipe:1'),'<f4').reshape(-1,8)
                self.assertGreater(np.abs(signal[:,i]).max(),.01)
                self.assertEqual(np.count_nonzero(np.delete(signal,i,axis=1)),0)

    def test_external(self):
        for asset in ['projects/other/movie.mov','https://example.org/clip','C:/client/movie.mov','projects/abc/../other/a.wav','projects/abc/missing.mov']:
            with self.assertRaises(ValueError):assets({'src':asset},'abc')

    def test_ramp_10bit(self):
        from forge_render import build_video_filter_graph
        cfg=dict(width=1024,height=64,fps=24,videoDuration=1,titles=[],brolls=[],_master10=True)
        graph=build_video_filter_graph(cfg,0,None,skip_titles=True)
        with tempfile.TemporaryDirectory() as d:
            f=Path(d)/'ramp.mov'
            ff('-f','lavfi','-i',"nullsrc=s=1024x64:r=24,format=yuv422p10le,geq=lum='64+X*876/1023':cb=512:cr=512",'-filter_complex',graph,'-map','[vout]','-frames:v','1','-c:v','prores_ks','-profile:v','3','-pix_fmt','yuv422p10le',f)
            samples=np.frombuffer(ff('-i',f,'-f','rawvideo','-pix_fmt','yuv422p10le','pipe:1'),'<u2')[:1024]
            self.assertGreater(len(np.unique(samples)),700)
