"""Instala a geracao de musica (ACE-Step 1.5) num ambiente proprio e baixa os modelos.

Mesmo formato da visao e da voz: nada entra no ambiente do editor.

    python tools/setup_musica.py            instala e baixa (~16,6 GB em disco)
    python tools/setup_musica.py --custos   so mostra o que vai baixar

O que acontece:
  1. clona o ACE-Step 1.5 em vendor/ace-step-1.5, numa revisao FIXA (a mesma
     que foi testada com o Klipe), e cria o ambiente dele com `uv sync`;
  2. confere que o PyTorch dele enxerga a placa — inclusive NVIDIA serie 50
     (Blackwell, sm_120), que so roda com CUDA 12.8+; o ACE-Step ja fixa
     torch 2.7.1+cu128;
  3. baixa o pacote principal de modelos (turbo 2B, VAE, codificador de
     texto, LM 1,7B) em models/musica. O Klipe NAO usa o LM (3,5 GB), mas ele
     fica: o ACE-Step confere o pacote inteiro ao carregar e, faltando uma
     parte, baixa o pacote todo de novo.

Precisa do `uv` (https://docs.astral.sh/uv/) e do git. Licenca do ACE-Step:
MIT (codigo e pesos). Apagar vendor/ace-step-1.5 e models/musica desfaz tudo.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
REPO = 'https://github.com/ace-step/ACE-Step-1.5.git'
REVISAO = 'ca1e85fe9430179831e6bc6be790c332190a3866'   # testada com o Klipe em 2026-12
ACE = ROOT / 'vendor' / 'ace-step-1.5'
PASTA = ROOT / 'models' / 'musica'

CUSTOS = {
    # Medido em 2026-12 numa instalacao real (RTX 5070): ambiente 7,2 GB,
    # modelos 9,4 GB; pico de placa 6,45 GB compondo 36 s.
    'disco_gb': 16.6,
    'vram_gb': 6.5,
    'resumo': 'ACE-Step 1.5 com o ambiente dele (~7,2 GB) e o pacote de modelos (~9,4 GB). '
              'Usa a placa so enquanto compoe e devolve tudo ao terminar.',
    'licenca': 'MIT (codigo e pesos)',
    'revisao': REVISAO,
}


def rodar(*args, cwd=None):
    print('$', ' '.join(str(a) for a in args), flush=True)
    subprocess.run([str(a) for a in args], cwd=cwd, check=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--custos', action='store_true', help='so mostra o que vai baixar, e sai')
    a = ap.parse_args()
    if a.custos:
        print(json.dumps(CUSTOS, ensure_ascii=False, indent=1))
        return 0
    for ferramenta in ('git', 'uv'):
        if not shutil.which(ferramenta):
            print(f'Falta o {ferramenta}. Instale e rode de novo.', file=sys.stderr)
            return 1

    if not (ACE / '.git').is_dir():
        ACE.parent.mkdir(parents=True, exist_ok=True)
        rodar('git', 'clone', REPO, ACE)
    rodar('git', 'fetch', '--quiet', 'origin', cwd=ACE)
    rodar('git', 'checkout', '--quiet', REVISAO, cwd=ACE)
    rodar('uv', 'sync', cwd=ACE)

    codigo = ('import json,torch;ok=torch.cuda.is_available();'
              'print(json.dumps({"torch":torch.__version__,"cuda":ok,'
              '"placa":torch.cuda.get_device_name(0) if ok else None,'
              '"arquiteturas":torch.cuda.get_arch_list() if ok else []}))')
    r = subprocess.run(['uv', 'run', 'python', '-c', codigo], cwd=ACE, capture_output=True, text=True, check=True)
    placa = json.loads(r.stdout.strip().splitlines()[-1])
    print('PyTorch:', json.dumps(placa, ensure_ascii=False), flush=True)
    if not placa['cuda']:
        print('AVISO: este PyTorch nao enxerga placa NVIDIA — a musica nao vai rodar.', flush=True)

    PASTA.mkdir(parents=True, exist_ok=True)
    rodar('uv', 'run', 'acestep-download', '--dir', PASTA, cwd=ACE)
    (PASTA / 'fontes.json').write_text(json.dumps(
        {'repositorio': REPO, 'revisao': REVISAO, 'torch': placa, 'licenca': CUSTOS['licenca']},
        ensure_ascii=False, indent=2), encoding='utf8')
    print('Musica instalada. Modelos em', PASTA, flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
