import ast
import os
import re
import unittest
from pathlib import Path
from unittest.mock import patch

from motioncore import ffbin, media_codec as codecs

class MediaPaths(unittest.TestCase):
    def test_no_fixed_executables(self):
        root = Path(__file__).resolve().parents[1]
        for folder in [root, root / 'motioncore',root / 'tools/estudio']:
            for file in folder.glob('*.py'):
                if file == Path(ffbin.__file__):
                    continue
                tree = ast.parse(file.read_text(encoding='utf-8-sig'))
                for node in ast.walk(tree):
                    if isinstance(node,ast.Constant) and isinstance(node.value,str):
                        self.assertFalse(re.match(r'(?i)^(?:[a-z]:[\\/]|/)(?:.*[\\/])?ff(?:mpeg|probe)(?:\.exe)?$',node.value),str(file))

    def test_mac_rejects_windows_and_finds_homebrew(self):
        ffbin._achar.cache_clear()
        self.addCleanup(ffbin._achar.cache_clear)
        with patch.object(ffbin.sys,'platform','darwin'), patch.object(ffbin,'_valid',
            side_effect=lambda p:str(p).replace('\\','/') in ('/opt/homebrew/bin/ffmpeg','/opt/homebrew/bin/ffprobe')), \
            patch.object(ffbin.shutil,'which',return_value=None), patch.dict(os.environ,{'KLIPE_FFMPEG':'C:/ffmpeg/bin/ffmpeg.exe'}):
            self.assertEqual(ffbin.ffmpeg().replace('\\','/'),'/opt/homebrew/bin/ffmpeg')
            self.assertEqual(ffbin.ffprobe().replace('\\','/'),'/opt/homebrew/bin/ffprobe')

    def test_previews_and_exports(self):
        with patch.object(codecs.sys,'platform','darwin'),patch.object(codecs,'probe_encoder') as probe:
            probe.return_value=True
            self.assertEqual(codecs.accelerator('h265'),'hevc_videotoolbox')
            self.assertIsNone(codecs.accelerator('av1'))
            self.assertEqual(codecs.h264(exe='ffmpeg')[1],'h264_videotoolbox')
            self.assertEqual(codecs.h264(exe='ffmpeg',cpu=True)[1],'libx264')
            probe.return_value=False
            self.assertEqual(codecs.h264(26,exe='ffmpeg')[1],'libx264')

    def test_mac_bitrate_and_real_probe(self):
        name='h264_videotoolbox'
        codecs.probe_encoder.cache_clear()
        self.addCleanup(codecs.probe_encoder.cache_clear)
        with patch.object(codecs.subprocess,'run') as run:
            run.return_value.returncode=0
            for w,h,preview,rate in [(1920,540,True,'4M'),(1920,1080,False,'17M'),
                                     (3840,1080,True,'17M'),(3840,2160,False,'66M')]:
                self.assertTrue(codecs.probe_encoder('ffmpeg',name,w,h,preview))
                flags=codecs.apple_flags(name,w,h,preview)
                self.assertEqual(flags[flags.index('-b:v')+1],rate)
                cmd=run.call_args.args[0]
                self.assertEqual(cmd[cmd.index('-c:v'):-3],flags)
            self.assertIn('46M', codecs.apple_flags('hevc_videotoolbox',3840,2160))
