"""Escolha do encoder com teste real do FFmpeg instalado."""
import sys
import subprocess
from functools import lru_cache
from .ffbin import ffmpeg

@lru_cache(maxsize=24)
def probe_encoder(exe, name, width=640, height=360, preview=False):
    try:
        args=[exe,'-nostdin','-v','error','-f','lavfi','-i',f'color=s={width}x{height}:d=0.1',
              '-frames:v','1']
        if name.endswith('_videotoolbox'):
            args += apple_flags(name,width,height,preview)
        else:
            args += ['-pix_fmt','yuv420p','-c:v',name]
        return subprocess.run(args+['-f','null','-'],capture_output=True,timeout=10).returncode==0
    except (OSError,subprocess.TimeoutExpired):
        return False

def accelerator(codec, platform=None):
    if codec=='prores':return None
    if (platform or sys.platform)=='darwin':
        return {'h264':'h264_videotoolbox','h265':'hevc_videotoolbox'}.get(codec)
    return {'h264':'h264_nvenc','h265':'hevc_nvenc','av1':'av1_nvenc'}.get(codec)

def apple_flags(name, width, height, preview=False):
    # 4/8 bits por pixel por segundo, convertidos para Mbit/s do FFmpeg.
    bitrate=max(3,round(width*height*(4 if preview else 8)/1_000_000))
    if name=='hevc_videotoolbox':bitrate=max(3,round(bitrate*.7))
    return ['-c:v',name,'-allow_sw','0','-b:v',f'{bitrate}M','-pix_fmt','yuv420p']+(
        ['-tag:v','hvc1'] if name=='hevc_videotoolbox' else [])

def h264(cq=19,preset='p5',*,exe=None,width=1920,height=1080,cpu=False):
    exe=exe or ffmpeg()
    name=accelerator('h264')
    if not cpu and probe_encoder(exe,name,width,height,preview=cq>=25):
        if name.endswith('_videotoolbox'):return apple_flags(name,width,height,cq>=25)
        return ['-c:v',name,'-preset',preset,'-cq',str(cq)]
    return ['-c:v','libx264','-preset','veryfast' if cq>=25 else 'fast','-crf',str(cq)]
