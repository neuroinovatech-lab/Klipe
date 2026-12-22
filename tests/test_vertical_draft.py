import unittest
from timeline_short import derivar

class VerticalDraft(unittest.TestCase):
    def test_reusa_fala_e_lut_mas_composicao_independente(self):
        trecho = dict(startSec=2,endSec=12)
        cfg = dict(videoDuration=15, cameraLuts={"A": "luz"}, personMaskSrc="horizontal",
                   captions=[dict(trecho, words=[dict(start=2,end=3,text="Antes"),dict(start=4,end=5,text="Aqui")])],
                   videoClips=[dict(trecho,cameraLut="A",lutMix=83,scale=2,colorNodes=[{}])])
        for field in ("sfx","musicTracks","zooms","shapes","brolls","titles","efeitoMascaras"):
            cfg[field] = [trecho]
        out = derivar(cfg,4,7,dict(verticalDraft=True,titleObjects=[dict(startSec=5,endSec=6,text="Vertical")]))
        for field in ("sfx","musicTracks","zooms","shapes","brolls","efeitoMascaras","personMaskSrc"):
            self.assertFalse(out.get(field))
        self.assertEqual(out['videoClips'],[dict(startSec=0,endSec=3,cameraLut="A",lutMix=83)])
        self.assertEqual(out['captions'][0]['text'],'Aqui')
        self.assertEqual(out['titles'],[dict(startSec=1,endSec=2,text='Vertical')])
        self.assertEqual(cfg['videoClips'][0]['scale'],2)
