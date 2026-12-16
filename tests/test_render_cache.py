import tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import montar_short
import forge_render


class CacheTests(unittest.TestCase):
    def test_reuso_e_invalidacao(self):
        with tempfile.TemporaryDirectory() as d:
            pasta = Path(d)
            origem = pasta / "base.mp4"
            origem.write_bytes(b"teste")
            def cortar(arquivo, saida, *args):
                saida.write_bytes(b"video completo")
            with patch.object(montar_short, "_recorta", side_effect=cortar) as mock:
                def gerar(inicio=1, x=50):
                    return montar_short.fonte_vertical(origem, pasta, inicio, 3, x, 40)
                a = gerar()
                self.assertEqual(a, gerar())
                self.assertEqual(mock.call_count, 1)
                a.write_bytes(b"")
                self.assertEqual(gerar().read_bytes(), b"video completo")
                self.assertNotEqual(gerar(2), a)
                self.assertNotEqual(gerar(x=35), a)
                origem.write_bytes(b"novo teste")
                self.assertNotEqual(gerar(), a)
                self.assertEqual(mock.call_count, 5)

    def test_falha_nao_publica(self):
        with tempfile.TemporaryDirectory() as d:
            pasta = Path(d)
            origem = pasta / "base.mp4"
            origem.touch()
            with patch.object(montar_short, "_recorta", side_effect=RuntimeError("interrompido")):
                with self.assertRaises(RuntimeError):
                    montar_short.fonte_vertical(origem, pasta, 1, 3, 50, 40)
            self.assertEqual(list(pasta.iterdir()), [origem])

    def test_titulos_em_ordem_e_sem_sondagem_duplicada(self):
        with tempfile.TemporaryDirectory() as d, patch.object(forge_render,'CACHE_BASE',Path(d)):
            pasta=Path(d)/'titles_indiv'
            pasta.mkdir()
            itens=[dict(text=texto,style='hero',startSec=t,endSec=t+1) for t,texto in [(3,'A'),(1,'B'),(2,'A')]]
            for item in itens:
                key=forge_render.title_hash(item,360,640,30)
                (pasta/(key+'.mov')).write_bytes(b'3'*2000)
            with patch.object(forge_render.subprocess,'run') as run:
                run.return_value.returncode=0
                run.return_value.stdout='1.0'
                result=forge_render.ensure_individual_titles(dict(titles=itens,width=360,height=640,fps=30,videoDuration=5))
                self.assertEqual(run.call_count,2)
                self.assertEqual([r[1] for r in result],[1,2,3])
