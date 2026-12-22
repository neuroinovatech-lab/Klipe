"""ffbin.py — onde estao o ffmpeg e o ffprobe NESTA maquina.

Cinco arquivos do caminho principal cravavam `C:\\ffmpeg\\bin\\ffmpeg.exe`.
Na maquina de quem escreveu funcionava; em qualquer outra, o render morria com
"arquivo nao encontrado" apontando pra um caminho que a pessoa nunca viu.

A ordem de busca vai do mais explicito ao mais generico, e cada degrau existe
por um motivo:

  1. KLIPE_FFMPEG        — a pessoa mandou usar ESTE. Ganha de tudo.
  2. klipe_settings.json — o que ela escolheu em Configuracoes, sem terminal.
  3. .klipe-runtime.json — par versionado escolhido pelo instalador.
  4. Instalacao local / C:\\ffmpeg\\bin — mantidos pra nao quebrar
                            a maquina onde ja funciona.
  5. PATH                — instalacao normal (choco, winget, apt, brew).

O resultado e memorizado: isto e chamado dentro de lacos de render, e
`shutil.which` bate no disco toda vez.

O ffprobe NAO e derivado por replace de string no caminho inteiro — trocar
"ffmpeg" por "ffprobe" em C:\\ffmpeg\\bin\\ffmpeg.exe produzia
C:\\ffprobe\\bin\\ffprobe.exe, que nao existe. Esse bug ja custou o cache
per-title inteiro uma vez: a validacao falhava sempre e todo render refazia
todos os titulos. So o NOME do arquivo muda.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
from functools import lru_cache
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent

# Onde o instalador do Klipe poe o ffmpeg. LOCALAPPDATA, e nao C:\ffmpeg, de
# proposito: C:\ exige administrador (testado — OSError sem elevacao), entao
# instalar la ou dispara UAC ou falha calado. Na pasta do usuario nao precisa
# de permissao nenhuma, e cada pessoa tem a sua.
INSTALADO = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Klipe" / "ffmpeg" / "bin"
_PADRAO_WIN = Path(r"C:\ffmpeg\bin")


# As configuracoes sairam da pasta do projeto: instalar e copiar a pasta, e
# as chaves de quem copiou nao podem viajar junto. A pasta antiga continua
# sendo lida em segundo lugar, para quem ainda nao migrou.
CONFIG_USUARIO = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Klipe" / "klipe_settings.json"


def _das_configuracoes(chave: str) -> str | None:
    for arq in (CONFIG_USUARIO, RAIZ / "klipe_settings.json"):
        try:
            j = json.loads(arq.read_text(encoding="utf-8-sig"))
            v = (j.get(chave) or "").strip()
            if v:
                return v
        except Exception:
            continue
    return None



def _valid(p):
    if not isinstance(p, (str, Path)) or not p:
        return False
    try:
        path = Path(p)
        return (path.is_absolute() and path.is_file() and
                (sys.platform == 'win32' or (path.suffix.lower() != '.exe' and os.access(path, os.X_OK))))
    except (ValueError, OSError):
        return False


@lru_cache(maxsize=4)
def _achar(nome: str) -> str:
    try:
        runtime = json.loads((RAIZ / '.klipe-runtime.json').read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        runtime = {}
    if not isinstance(runtime, dict):
        runtime = {}
    binary = nome + ('.exe' if sys.platform == 'win32' else '')
    for path, ff in (
        (os.getenv('KLIPE_' + nome.upper()), os.getenv('KLIPE_FFMPEG')),
        (_das_configuracoes(nome + '_path'), _das_configuracoes('ffmpeg_path')),
        (runtime.get(nome), runtime.get('ffmpeg')),
    ):
        if _valid(path):
            return str(path)
        if nome == 'ffprobe' and _valid(ff):
            sibling = Path(ff).with_name(binary)
            if _valid(sibling):
                return str(sibling)
    for folder in ([INSTALADO, _PADRAO_WIN] if sys.platform == 'win32' else [INSTALADO]):
        if _valid(folder / binary):
            return str(folder / binary)
    found = shutil.which(nome)
    if _valid(found):
        return found
    if sys.platform == 'darwin':
        for folder in ('/opt/homebrew/bin', '/usr/local/bin', '/opt/homebrew/opt/ffmpeg/bin', '/usr/local/opt/ffmpeg/bin'):
            candidate = Path(folder) / binary
            if _valid(candidate):
                return str(candidate)
    return nome


def ffmpeg() -> str:
    return _achar("ffmpeg")


def ffprobe() -> str:
    return _achar("ffprobe")


def diagnostico() -> dict:
    """Pra interface poder mostrar o que foi encontrado, e onde."""
    return {
        "ffmpeg": ffmpeg(),
        "ffprobe": ffprobe(),
        "ffmpeg_ok": _valid(ffmpeg()),
        "ffprobe_ok": _valid(ffprobe()),
    }


if __name__ == "__main__":
    for k, v in diagnostico().items():
        print(f"  {k:<12} {v}")
