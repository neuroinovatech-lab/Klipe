"""Teste portátil do mesmo FFmpeg e FFprobe usados na edição."""
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from motioncore.ffbin import diagnostico

def run(*args):
    return subprocess.check_output(args, cwd=ROOT, timeout=30, encoding='utf-8', errors='replace').strip()

def main():
    resolved = diagnostico()
    node = os.environ.get('KLIPE_CHECK_NODE', 'node')
    for tool in ('ffmpeg','ffprobe'):
        if not resolved[tool+'_ok']:
            raise RuntimeError(f'{tool} indisponível')
        js = run(node, '-e',
            "const b=require('./klipe-binaries.cjs');console.log(b.resolveBinary(process.argv[1]))", tool)
        if not os.path.samefile(resolved[tool], js):
            raise RuntimeError(f'{tool} diferente no Node ({js}) e no Python ({resolved[tool]})')
        print(run(resolved[tool], '-version').splitlines()[0])
    with tempfile.TemporaryDirectory(prefix='Klipe mídia ') as temp:
        output=Path(temp)/'prévia com espaço.mp4'
        run(resolved['ffmpeg'],'-nostdin','-v','error','-f','lavfi','-i',
            'color=c=teal:s=320x180:r=24:d=0.5','-c:v','libx264','-pix_fmt','yuv420p',str(output))
        stream=json.loads(run(resolved['ffprobe'],'-v','error','-show_entries',
            'stream=codec_name,width,height,nb_frames','-of','json',str(output)))['streams'][0]
        if (stream['codec_name'],stream['width'],stream['height'],int(stream['nb_frames']))!=('h264',320,180,12):
            raise RuntimeError('Vídeo de verificação incompleto.')
    print('KLIPE_FFMPEG_OK')

if __name__=='__main__':
    main()
