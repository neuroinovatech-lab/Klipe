"""Instala a narracao local (Qwen3-TTS) num ambiente proprio e baixa os modelos.

Mesmo formato da visao (tools/setup_assistant_vision.py): nada disso entra no
ambiente do editor. O editor roda sem PyTorch; a voz precisa dele, entao mora
em `.venv-voz` e os pesos em `models/voz/`. Apagar as duas pastas desfaz tudo.

    python tools/setup_voz.py            instala e baixa (~9,7 GB em disco)
    python tools/setup_voz.py --custos   so mostra o que vai baixar

Modelos (Apache 2.0, Alibaba Qwen):
  - Qwen3-TTS-12Hz-0.6B-Base         clona uma voz a partir de ~3-10 s de audio
  - Qwen3-TTS-12Hz-0.6B-CustomVoice  vozes prontas (nenhuma nativa de portugues)
O codec de audio (speech_tokenizer/) ja vem DENTRO de cada modelo — o
repositorio separado Qwen3-TTS-Tokenizer-12Hz nao e necessario.

Placa NVIDIA serie 50 (Blackwell, sm_120) so roda com PyTorch compilado para
CUDA 12.8 ou mais novo. Por isso o torch vem do indice cu128 ANTES do qwen-tts:
se viesse pelo PyPI, no Windows chegaria a versao so-CPU e a voz rodaria na
CPU sem ninguem perceber.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / '.venv-voz'
PASTA = ROOT / 'models' / 'voz'
TORCH_INDEX = 'https://download.pytorch.org/whl/cu128'

MODELOS = {
    'clone': 'Qwen/Qwen3-TTS-12Hz-0.6B-Base',
    'prontas': 'Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice',
}

CUSTOS = {
    # Medido em 2026-12 numa instalacao real (RTX 5070): ambiente 5,0 GB,
    # modelos 4,7 GB; pico de placa 2,45 GB gerando 8 frases em lote.
    'disco_gb': 9.7,
    'vram_gb': 2.5,
    'ram_gb': 3.0,
    'resumo': 'PyTorch para CUDA 12.8 (~5 GB) + dois modelos de 0,6B (~4,7 GB): '
              'um clona voz, o outro tem as vozes prontas. '
              'Ocupa a placa so enquanto gera e devolve tudo ao terminar.',
    'licenca': 'Apache 2.0 (pesos e codigo)',
    'modelos': MODELOS,
}


def python_do_env():
    return ENV / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')


def pip(py, *args):
    subprocess.run([str(py), '-m', 'pip', 'install', '--disable-pip-version-check', *args], check=True)


def conferir_placa(py):
    """Diz em que a voz vai rodar. Falhar em silencio aqui e o pior caso:
    funciona, mas 20x mais lento, e ninguem sabe por que."""
    codigo = ('import json,torch;'
              'ok=torch.cuda.is_available();'
              'print(json.dumps({"torch":torch.__version__,"cuda":ok,'
              '"placa":torch.cuda.get_device_name(0) if ok else None,'
              '"arquiteturas":torch.cuda.get_arch_list() if ok else []}))')
    r = subprocess.run([str(py), '-c', codigo], capture_output=True, text=True, check=True)
    return json.loads(r.stdout.strip().splitlines()[-1])


def baixar_modelos(py):
    PASTA.mkdir(parents=True, exist_ok=True)
    codigo = (
        'import json,sys\n'
        'from huggingface_hub import snapshot_download, HfApi\n'
        'pasta, modelos = sys.argv[1], json.loads(sys.argv[2])\n'
        'fontes = {}\n'
        'for nome, repo in modelos.items():\n'
        '    destino = pasta + "/" + repo.split("/")[-1]\n'
        '    snapshot_download(repo, local_dir=destino)\n'
        '    fontes[nome] = {"repo": repo, "revisao": HfApi().model_info(repo).sha, "pasta": destino}\n'
        'print(json.dumps(fontes))\n'
    )
    r = subprocess.run([str(py), '-c', codigo, str(PASTA), json.dumps(MODELOS)],
                       capture_output=True, text=True, check=True)
    return json.loads(r.stdout.strip().splitlines()[-1])


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--custos', action='store_true', help='so mostra o que vai baixar, e sai')
    a = ap.parse_args()
    if a.custos:
        print(json.dumps(CUSTOS, ensure_ascii=False, indent=1))
        return 0

    py = python_do_env()
    if not py.exists():
        print('Criando', ENV, flush=True)
        venv.EnvBuilder(with_pip=True).create(ENV)
    print('Instalando PyTorch (CUDA 12.8)...', flush=True)
    pip(py, 'torch', '--index-url', TORCH_INDEX)
    print('Instalando qwen-tts...', flush=True)
    pip(py, '-r', str(ROOT / 'requirements-voz.txt'))

    placa = conferir_placa(py)
    print('PyTorch:', json.dumps(placa, ensure_ascii=False), flush=True)
    if not placa['cuda']:
        print('AVISO: sem CUDA neste PyTorch — a voz vai rodar na CPU (muito mais lenta).', flush=True)

    print('Baixando modelos para', PASTA, flush=True)
    fontes = baixar_modelos(py)
    (PASTA / 'fontes.json').write_text(json.dumps(
        {'modelos': fontes, 'torch': placa, 'licenca': CUSTOS['licenca']},
        ensure_ascii=False, indent=2), encoding='utf8')
    print('Voz instalada em', ENV, flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
