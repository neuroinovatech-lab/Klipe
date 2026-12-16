import copy
from pathlib import Path
import unittest
from timeline_short import derivar, validar_render


def trecho(a,b,**kw):
    return dict(startSec=a,endSec=b,**kw)


class TestShorts(unittest.TestCase):
    def setUp(self):
        self.cfg = dict(videoDuration=20,fps=30,videoSrc=Path(__file__).name)

    def test_apoio_velocidade_e_curva(self):
        self.cfg['brolls']=[trecho(8,14,speed=2,srcStart=3,keyframes={'scale':[[0,1],[3,2]]})]
        original=copy.deepcopy(self.cfg)
        b=derivar(self.cfg,10,15)['brolls'][0]
        self.assertEqual((b['startSec'],b['endSec'],b['srcStart']),(0,4,7))
        self.assertEqual(b['keyframes']['scale'],[[-2,1],[1,2]])
        self.assertEqual(original,self.cfg)

    def test_musica(self):
        self.cfg['musicTracks']=[trecho(5,18,srcStart=2,fadeIn=1,fadeOut=2)]
        self.assertEqual(derivar(self.cfg,10,15)['musicTracks'],[trecho(0,5,srcStart=7,fadeIn=0,fadeOut=0)])

    def test_sfx_inclusive_exclusive(self):
        self.cfg['sfx']=[trecho(9,11),trecho(12,13),trecho(14,18),trecho(15,16),trecho(11,11.03)]
        self.assertEqual(derivar(self.cfg,10,15)['sfx'],[trecho(0,1,srcStart=1),trecho(2,3),trecho(4,5),trecho(1,1.03)])

    def test_video_e_regiao(self):
        for k in ['videoClips','audioRegions','titles']:
            self.cfg[k]=[trecho(8,13,scale=1.2)]
            self.assertEqual(derivar(self.cfg,10,15)[k],[trecho(0,3,scale=1.2)])

    def test_palavras_e_ajustes(self):
        self.cfg['captions']=[trecho(8,11,words=[dict(start=8,end=9),dict(start=9,end=11)])]
        self.cfg['titles']=[trecho(8,11)]
        novo=derivar(self.cfg,10,15,dict(titleObjects=[],musicObjects=[trecho(12,13)]))
        self.assertEqual(novo['captions'][0]['words'],[dict(start=0,end=1)])
        self.assertFalse(novo['titles'])
        self.assertEqual(novo['musicTracks'],[trecho(2,3)])

    def test_validacao(self):
        for a,b in [(0,0),(-1,2),(3,21),(2,float('nan'))]:
            with self.assertRaises(ValueError):
                derivar(self.cfg,a,b)
        self.cfg['sfx']=[trecho(8,9,src='inexistente.wav')]
        with self.assertRaisesRegex(ValueError,'sfx #1'):
            validar_render(self.cfg,Path(__file__).parent)
        validar_render(derivar(self.cfg,10,15),Path(__file__).parent)

    def test_mascara(self):
        self.cfg['efeitoMascaras']=[trecho(8,14,src='mask.mp4')]
        self.assertEqual(derivar(self.cfg,10,15)['efeitoMascaras'][0]['startSec'],-2)

    def test_cache_voz(self):
        from forge_render import stems_hash
        self.assertNotEqual(stems_hash(self.cfg),stems_hash(dict(self.cfg,videoSrc='outra.mp4')))
