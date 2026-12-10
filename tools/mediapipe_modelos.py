"""Modelos do MediaPipe que o Klipe usa, todos do catalogo oficial do Google.

O recorte da pessoa (selfie_multiclass) continua em models/ como sempre foi.
O resto mora em models/mediapipe/. Cada um e baixado uma vez, conferido pelo
tamanho, e o sha256 fica anotado em models/mediapipe/origem.json.

Uso:
    python tools/mediapipe_modelos.py            # baixa o que falta
    python tools/mediapipe_modelos.py --listar   # mostra o que tem e o que falta
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
import urllib.request

RAIZ = Path(__file__).resolve().parents[1]
BASE = 'https://storage.googleapis.com/mediapipe-models/'

# chave -> (arquivo, caminho no catalogo, bytes, para que serve)
CATALOGO = {
    'maos': ('gesture_recognizer.task', 'gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
             8373440, 'maos (21 pontos cada, ate a ponta dos dedos) e 7 gestos'),
    'corpo': ('pose_landmarker_full.task', 'pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
              9398198, 'corpo (33 pontos: ombros, cotovelos, pulsos, quadril, joelhos, pes)'),
    'rosto': ('face_landmarker.task', 'face_landmarker/face_landmarker/float16/1/face_landmarker.task',
              3758596, 'rosto (478 pontos: olhos, iris, boca, sobrancelhas) e 52 expressoes'),
    'objetos': ('efficientdet_lite2.tflite', 'object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite',
                12138859, 'objetos (80 tipos: copo, celular, livro, garrafa, cachorro...)'),
    'objeto_ponto': ('magic_touch.tflite', 'interactive_segmenter/magic_touch/float32/1/magic_touch.tflite',
                     6227884, 'recortar o objeto que se aponta num quadro'),
    'sons': ('yamnet.tflite', 'audio_classifier/yamnet/float32/1/yamnet.tflite',
             4126810, 'sons (521 tipos: risada, aplauso, musica, latido, palmas...)'),
}


def pasta(raiz: Path = RAIZ) -> Path:
    return Path(raiz) / 'models' / 'mediapipe'


def caminho(chave: str, raiz: Path = RAIZ) -> Path:
    return pasta(raiz) / CATALOGO[chave][0]


def presente(chave: str, raiz: Path = RAIZ) -> bool:
    p = caminho(chave, raiz)
    return p.is_file() and p.stat().st_size == CATALOGO[chave][2]


def baixar(chaves=None, raiz: Path = RAIZ, log=print) -> list[str]:
    """Baixa os modelos que faltam (todos, se `chaves` for None)."""
    chaves = list(CATALOGO) if chaves is None else list(chaves)
    destino = pasta(raiz)
    destino.mkdir(parents=True, exist_ok=True)
    origem_arq = destino / 'origem.json'
    try:
        origem = json.loads(origem_arq.read_text(encoding='utf8'))
    except (OSError, ValueError):
        origem = {}
    baixados = []
    for chave in chaves:
        arquivo, rel, tamanho, _ = CATALOGO[chave]
        alvo = destino / arquivo
        if presente(chave, raiz):
            continue
        log(f'baixando {arquivo} ({tamanho / 1e6:.1f} MB) do catalogo oficial do MediaPipe...')
        tmp = alvo.with_suffix(alvo.suffix + '.download')
        try:
            with urllib.request.urlopen(BASE + rel, timeout=120) as fonte, tmp.open('wb') as saida:
                while bloco := fonte.read(1 << 20):
                    saida.write(bloco)
            if tmp.stat().st_size != tamanho:
                raise RuntimeError(f'download incompleto de {arquivo}')
            tmp.replace(alvo)
        finally:
            tmp.unlink(missing_ok=True)
        origem[arquivo] = {'url': BASE + rel, 'bytes': tamanho,
                           'sha256': hashlib.sha256(alvo.read_bytes()).hexdigest()}
        baixados.append(arquivo)
    if baixados:
        origem_arq.write_text(json.dumps(origem, indent=2), encoding='utf8')
    return baixados


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--listar', action='store_true')
    ap.add_argument('chaves', nargs='*', help='quais baixar (padrao: todos)')
    a = ap.parse_args()
    if a.listar:
        for chave, (arquivo, _, tamanho, para) in CATALOGO.items():
            print(f"{'ok   ' if presente(chave) else 'FALTA'} {chave:13} {arquivo:28} {tamanho / 1e6:5.1f} MB  {para}")
        return 0
    desconhecidas = [c for c in a.chaves if c not in CATALOGO]
    if desconhecidas:
        print('desconhecido: ' + ', '.join(desconhecidas) + '. Use: ' + ', '.join(CATALOGO), file=sys.stderr)
        return 2
    baixados = baixar(a.chaves or None)
    print('modelos do MediaPipe prontos' + (f' (baixados: {", ".join(baixados)})' if baixados else ''))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
