"""Benchmark local de reexportação, isolado dos projetos reais. Só usa mídia sintética."""
from pathlib import Path
import argparse
import json
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ))
from motioncore.ffbin import ffmpeg


def executar(pasta, motor):
    for arquivo in ['montar_short.py', 'timeline_short.py', 'forge_render.py']:
        shutil.copyfile(motor / arquivo, pasta / arquivo)
    shutil.copytree(motor / 'motioncore', pasta / 'motioncore',
                    ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
    projeto = pasta / 'public/projects/qa'
    projeto.mkdir(parents=True)
    origem = projeto / 'base.mp4'
    subprocess.run([ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i',
                    'testsrc2=size=1280x720:rate=30:duration=7', '-f', 'lavfi', '-i',
                    'sine=frequency=523:duration=7', '-ac', '2', '-c:v', 'libx264',
                    '-preset', 'veryfast', '-pix_fmt', 'yuv420p', str(origem)], check=True)
    cfg = dict(videoSrc='projects/qa/base.mp4', videoDuration=7, fps=30, width=1280,
               height=720, showProgressBar=False, titles=[], sfx=[], brolls=[], musicTracks=[])
    config = projeto / 'edit_config.json'
    config.write_text(json.dumps(cfg), encoding='utf8')
    tempos, assinaturas = [], []
    for i in range(4):
        nome = f'teste{i}.mp4'
        inicio = time.perf_counter()
        subprocess.run([sys.executable, '-B', 'montar_short.py', str(config), '--inicio', '0.5',
                        '--fim', '6.5', '--saida', nome], cwd=pasta, check=True)
        tempos.append(round(time.perf_counter()-inicio, 3))
        if i in (0, 3):
            assinaturas.append(subprocess.check_output([ffmpeg(), '-v', 'error', '-i',
                str(projeto / 'renders' / nome), '-map', '0:v', '-map', '0:a',
                '-f', 'streamhash', '-'], text=True))
    if not assinaturas[0] or assinaturas[0] != assinaturas[1]:
        raise RuntimeError('Imagem ou áudio mudou na reexportação')
    return dict(primeira=tempos[0], repeticoes=tempos[1:], mediana=statistics.median(tempos[1:]),
                assinatura=assinaturas[0])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--referencia',type=Path)
    parser.add_argument('--salvar',type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='klipe-bench-') as tmp:
        resultado = executar(Path(tmp), RAIZ)
    print(json.dumps(resultado, indent=2))
    if args.referencia:
        ref = json.loads(args.referencia.read_text(encoding='utf8'))
        if resultado['assinatura'] != ref['assinatura']:
            sys.exit('Áudio ou imagem diferente da referência. Confira também a versão do encoder.')
        if resultado['mediana'] > ref['mediana'] * 1.05:
            sys.exit('Reexportação mais de 5% acima da mediana de referência. Repita em condições equivalentes.')
    if args.salvar:
        with args.salvar.open('x',encoding='utf8') as arq:
            json.dump(resultado, arq, indent=2)
