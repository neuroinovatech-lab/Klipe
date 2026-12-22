"""Use o OpenGL do Mesa somente no processo de teste do runner Windows."""
import ctypes
import os
from pathlib import Path
import sys
import unittest

if __name__ == '__main__':
    dll = Path(sys.argv[1]).resolve(strict=True)
    directory = os.add_dll_directory(str(dll.parent))
    mesa = ctypes.WinDLL(str(dll))
    import moderngl
    ctx = moderngl.create_standalone_context(require=330)
    renderer = ctx.info['GL_RENDERER']
    print('OpenGL:', renderer, flush=True)
    if 'llvmpipe' not in renderer.lower():
        raise RuntimeError('Falha ao iniciar Mesa por software')
    ctx.release()
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    suite = unittest.defaultTestLoader.discover('tests', pattern='test_*.py')
    if suite.countTestCases() == 0:
        raise RuntimeError('Nenhum teste encontrado')
    sys.exit(not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful())
