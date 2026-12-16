import subprocess, tempfile, unittest
from pathlib import Path
from forge_render import build_video_filter_graph, FFMPEG_EXTERNAL, comando_compacto
from motioncore.camadas_mov import listas, distribuir

class Camadas(unittest.TestCase):
    def test_fita_recusa_sobreposicao(self):
        from unittest.mock import patch
        from motioncore.merge_titles import merge
        with tempfile.TemporaryDirectory() as tmp, patch("motioncore.merge_titles._frames",return_value=30):
            self.assertIsNone(merge([("a.mov",0,1),("b.mov",.5,1.5)],
                Path(tmp)/"out.mov",64,64,30,2,ffmpeg=FFMPEG_EXTERNAL,log=lambda _:None))

    def test_caminho(self):
        p=Path.cwd()
        cmd=['ffmpeg','-i',str(p/'a.wav'),'-i',str(p/'b.wav'),'-i',str(p.parent/'c.wav')]
        args,base=comando_compacto(cmd)
        self.assertEqual(base,p)
        self.assertEqual(args[2:5],['./a.wav','-i','./b.wav'])
        self.assertEqual(args[-1],cmd[-1])

    def test_cores_ordem_e_tempo(self):
        with tempfile.TemporaryDirectory() as tmp:
            pasta=Path(tmp)
            arquivos=[]
            for i, color in enumerate(('red','blue','yellow')):
                path=pasta/f'cor {i}.mov'
                subprocess.run([FFMPEG_EXTERNAL,'-v','error','-f','lavfi','-i',
                  f'color={color}@0.65:s=64x64:r=24000/1001:d=1.5,format=argb,drawbox=x=12:y=12:w=20:h=20:c=white:t=fill:enable=lt(t\\,0.25)',
                  '-c:v','qtrle',str(path)],check=True)
                arquivos.append(path)
            entradas=[(arquivos[i%3],a,b,{}) for i,(a,b) in enumerate(
                [(0,.74),(.13,.58),(.44,.96),(.98,1.7),(1.02,1.5),(1.83,2.5),(2.5,2.96),(2.58,2.95)])]
            def render(itens):
                args=[FFMPEG_EXTERNAL,'-v','error','-filter_complex_threads','1',
                    '-f','lavfi','-i','color=black:s=64x64:r=24000/1001:d=3']
                info=[]
                for i,item in enumerate(itens,1):
                    args+=['-itsoffset',str(item[1])]
                    if len(item)>5:
                        args+=['-f','concat','-safe','0','-protocol_whitelist','file']
                    args+=['-i',str(item[0])]
                    info.append((i,*item[1:]))
                graph=build_video_filter_graph(dict(width=64,height=64,fps=24000/1001,videoDuration=3),
                                               0,None,titles_indiv=info)
                return subprocess.check_output(args+['-filter_complex',graph,'-map','[vout]',
                    '-t','3','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],timeout=30)
            a,b=render(entradas),render(listas(entradas,pasta))
            passo=64*64*3
            self.assertEqual(len(a),passo*72)
            self.assertEqual(len(a),len(b))
            self.assertEqual([i for i in range(72) if a[i*passo:(i+1)*passo]!=b[i*passo:(i+1)*passo]],[])

