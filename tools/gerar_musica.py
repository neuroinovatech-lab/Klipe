#!/usr/bin/env python3
"""gerar_musica.py — compõe uma trilha instrumental a partir de uma descrição.

Roda com o python do ACE-Step 1.5 (vendor/ace-step-1.5/.venv), NÃO com o do
editor: o editor não tem PyTorch e não deve ter. Instalação em
tools/setup_musica.py.

    gerar_musica.py --descricao "tensa, sintetizadores escuros" --segundos 60 \
                    --saida trilha.wav [--drop 35] [--bpm 120] [--semente 7]

── O DROP NO SEGUNDO X ──────────────────────────────────────────────────
O ACE-Step não aceita "drop aos 35 s" como comando, e as duas saídas óbvias
falharam no teste (2026-12): repintar do segundo X ao fim vira encerramento
com fade-out; repintar a introdução como "sem bateria" é ignorado, porque o
modelo se mantém coerente com o resto da trilha. Então o modelo compõe a
trilha inteira na energia do drop e o ARRANJO é automação, como faria um DJ:
  · introdução atrás de um filtro (escura, mas com o groove);
  · na subida o filtro abre e o GRAVE SAI (passa-altas subindo);
  · um respiro curto de silêncio;
  · no segundo X entra tudo — e a volta do grave é o que faz o drop bater.
Determinístico: a virada cai onde a edição pede, sempre.

── O FIM ────────────────────────────────────────────────────────────────
O modelo encerra a música uns 4 s antes da duração pedida (silêncio no
fim, medido nos dois testes). Por isso gera 6 s a mais e corta na duração
pedida com um fade de 1,5 s: a trilha toca até o fim do vídeo.

── POR QUE UM PROCESSO POR TRILHA ───────────────────────────────────────
Carrega, gera e MORRE. `torch.cuda.empty_cache()` devolve memória ao
alocador do torch, não ao sistema; modelo residente seguraria ~7 GB da placa
pra sempre. Processo que termina devolve tudo.

Saída: a última linha do stdout é um JSON. Falha prevista sai como
{"ok": false, "erro", "detalhe", "comofazer"} com código 0 — quem chama lê
JSON, e "falta instalar" não é a mesma coisa que um crash.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ACE = ROOT / 'vendor' / 'ace-step-1.5'
CHECKPOINTS = ROOT / 'models' / 'musica'
MODELO = 'acestep-v15-turbo'      # 2B: o XL (4B) fica no limite em 12 GB
SEG_MIN, SEG_MAX = 10, 240


class ErroLegivel(Exception):
    def __init__(self, msg, detalhe='', comofazer=''):
        super().__init__(msg)
        self.msg, self.detalhe, self.comofazer = msg, detalhe, comofazer

    def como_json(self):
        return {'ok': False, 'erro': self.msg, 'detalhe': self.detalhe, 'comofazer': self.comofazer}


def _carregar():
    os.environ.setdefault('ACESTEP_CHECKPOINTS_DIR', str(CHECKPOINTS))
    # O ACE-Step grava .cache/ na pasta atual se nao souber a raiz dele; sem isto
    # aparecia um .cache/ solto na raiz do Klipe.
    os.environ.setdefault('ACESTEP_PROJECT_ROOT', str(ACE))
    if str(ACE) not in sys.path:
        sys.path.insert(0, str(ACE))
    try:
        import torch
        from acestep.handler import AceStepHandler
        from acestep.llm_inference import LLMHandler
        from acestep.inference import GenerationParams, GenerationConfig, generate_music
    except Exception as e:
        raise ErroLegivel('a música não está instalada neste ambiente.',
                          detalhe=str(e).strip().split('\n')[-1],
                          comofazer='Rode uma vez:\n  python tools/setup_musica.py\n'
                                    'Ele baixa o ACE-Step e os modelos (~10 GB) e diz onde ficaram.')
    if not (CHECKPOINTS / MODELO).is_dir():
        raise ErroLegivel('os modelos de música não foram baixados.',
                          detalhe=f'não achei {CHECKPOINTS / MODELO}',
                          comofazer='Rode: python tools/setup_musica.py')
    if not torch.cuda.is_available():
        raise ErroLegivel('a música precisa de placa NVIDIA e nenhuma foi encontrada.',
                          comofazer='No computador sem placa, use a biblioteca de músicas.')
    return torch, AceStepHandler, LLMHandler, GenerationParams, GenerationConfig, generate_music


def _filtro_variavel(trecho, sr, tipo, cortes, bloco=256):
    """Filtro de 2ª ordem com corte mudando bloco a bloco (~5 ms), carregando
    o estado entre blocos — sem estalo audível e rápido em scipy."""
    import numpy as np
    from scipy.signal import butter, sosfilt
    saida, zi = np.empty_like(trecho), None
    for i, a in enumerate(range(0, len(trecho), bloco)):
        sos = butter(2, float(np.clip(cortes[i], 20.0, sr * 0.45)), btype=tipo, fs=sr, output='sos')
        if zi is None:
            zi = np.zeros((sos.shape[0], 2, trecho.shape[1]))
        saida[a:a + bloco], zi = sosfilt(sos, trecho[a:a + bloco], axis=0, zi=zi)
    return saida


def montar_drop(audio, sr, drop, subida=6.0, respiro=0.18):
    """O arranjo do drop por automação (ver o topo do arquivo)."""
    import numpy as np
    x = np.array(audio, dtype=np.float32, copy=True)
    if x.ndim == 1:
        x = x[:, None]
    bloco = 256
    i_drop = int(round(drop * sr))
    subida = min(subida, drop * 0.5)
    i_sub = max(0, i_drop - int(subida * sr))

    # introdução: passa-baixa fixo em 900 Hz, -2 dB
    if i_sub > 0:
        nb = -(-i_sub // bloco)
        x[:i_sub] = _filtro_variavel(x[:i_sub], sr, 'lowpass', np.full(nb, 900.0)) * 10 ** (-2 / 20)

    # subida: passa-baixa abre 900 Hz → 14 kHz e passa-altas tira o grave 30 → 400 Hz
    n = i_drop - i_sub
    nb = -(-n // bloco)
    t = (np.arange(nb) + 0.5) / nb
    trecho = _filtro_variavel(x[i_sub:i_drop], sr, 'lowpass', 900.0 * (14000.0 / 900.0) ** (t ** 1.4))
    trecho = _filtro_variavel(trecho, sr, 'highpass', 30.0 * (400.0 / 30.0) ** (t ** 2))
    ganho = 10 ** ((-2.0 + 2.0 * np.linspace(0, 1, n)) / 20)
    x[i_sub:i_drop] = trecho * ganho[:, None]

    # respiro: -30 dB com rampa de 15 ms na entrada
    r, rampa = int(respiro * sr), int(0.015 * sr)
    if r > 2 * rampa and i_drop - r > 0:
        env = np.full(r, 10 ** (-30 / 20), dtype=np.float32)
        env[:rampa] = np.linspace(1, env[rampa], rampa)
        x[i_drop - r:i_drop] *= env[:, None]
    return x


def cortar_com_fade(audio, sr, segundos, fade=1.5):
    import numpy as np
    x = audio[:int(round(segundos * sr))].copy()
    f = min(len(x), int(fade * sr))
    x[len(x) - f:] *= np.linspace(1, 0, f, dtype=np.float32)[:, None] ** 2
    pico = float(np.abs(x).max()) or 1.0
    return x * (10 ** (-1 / 20) / pico)          # pico a -1 dBFS


def medir_salto(audio, sr, drop, janela=2.0):
    """Quanto o drop sobe em dB: RMS de 1 s depois contra 1 s antes (sem o
    respiro), no total e só no grave (40–150 Hz). É o número que diz se o
    drop existe — o grave voltando é o que o ouvido sente."""
    import numpy as np
    from scipy.signal import butter, sosfilt
    m = (audio.mean(axis=1) if audio.ndim > 1 else audio).astype(np.float64)
    i, j = int(drop * sr), int(janela / 2 * sr)
    antes, depois = slice(max(0, i - int(0.25 * sr) - j), i - int(0.25 * sr)), slice(i, i + j)
    rms = lambda s: 20 * np.log10(np.sqrt(np.mean(s ** 2)) + 1e-9)
    g = sosfilt(butter(4, [40, 150], btype='bandpass', fs=sr, output='sos'), m)
    return {'total_db': round(float(rms(m[depois]) - rms(m[antes])), 1),
            'grave_db': round(float(rms(g[depois]) - rms(g[antes])), 1)}


def gerar(descricao, saida, segundos=60.0, drop=None, descricao_drop='', bpm=None,
          semente=7, passos=8):
    torch, AceStepHandler, LLMHandler, GenerationParams, GenerationConfig, generate_music = _carregar()
    segundos = float(min(SEG_MAX, max(SEG_MIN, segundos)))
    if drop is not None and not (2.0 <= float(drop) <= segundos - 3.0):
        raise ErroLegivel('o drop precisa cair dentro da trilha.',
                          detalhe=f'drop={drop}s, trilha={segundos}s',
                          comofazer='Escolha um segundo entre 2 e (duração - 3).')

    t0 = time.time()
    dit = AceStepHandler()
    msg, ok = dit.initialize_service(project_root=str(ACE), config_path=MODELO, device='cuda')
    if not ok:
        raise ErroLegivel('não consegui carregar o modelo de música.', detalhe=str(msg)[-400:])
    # Sem o modelo de linguagem (o "thinking"): ele ajuda a escrever letra e
    # metadados, coisa que trilha instrumental não usa, e custaria mais ~3 GB
    # numa placa de 12 GB que já está no limite.
    llm = LLMHandler()
    carga = time.time() - t0

    pasta = Path(tempfile.mkdtemp(prefix='klipe_musica_'))
    comum = dict(instrumental=True, lyrics='[Instrumental]', thinking=False,
                 inference_steps=int(passos), shift=3.0, seed=int(semente))
    cfg = GenerationConfig(batch_size=1, audio_format='wav', use_random_seed=False, seeds=[int(semente)])

    def rodar(params, subpasta):
        r = generate_music(dit, llm, params, cfg, save_dir=str(pasta / subpasta))
        if not r.success or not r.audios:
            raise ErroLegivel('a geração falhou.', detalhe=str(getattr(r, 'error', ''))[-400:])
        return r.audios[0]['path']

    t1 = time.time()
    try:
        torch.cuda.reset_peak_memory_stats()
        caption = descricao if drop is None else (
            descricao_drop or (descricao + ', huge drop, heavy drums and bass, full energy'))
        bruto = rodar(GenerationParams(caption=caption[:512], duration=segundos + 6.0,
                                       bpm=bpm, **comum), 'a')
        pico = torch.cuda.max_memory_allocated() / 2**30
    finally:
        del dit, llm
        torch.cuda.empty_cache()
    geracao = time.time() - t1

    import soundfile as sf
    audio, sr = sf.read(bruto, dtype='float32', always_2d=True)
    salto = None
    if drop is not None:
        audio = montar_drop(audio, sr, float(drop))
    audio = cortar_com_fade(audio, sr, segundos)
    if drop is not None:
        salto = medir_salto(audio, sr, float(drop))
    saida = Path(saida)
    saida.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(saida), audio, sr, subtype='PCM_16')
    shutil.rmtree(pasta, ignore_errors=True)
    return {'ok': True, 'arquivo': str(saida), 'segundos': round(len(audio) / sr, 3), 'drop': drop,
            'salto_drop': salto, 'semente': int(semente), 'carga_s': round(carga, 1),
            'geracao_s': round(geracao, 1), 'vram_pico_gb': round(pico, 2)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--descricao', required=True, help='o clima, em palavras (inglês rende melhor)')
    ap.add_argument('--saida', required=True)
    ap.add_argument('--segundos', type=float, default=60.0)
    ap.add_argument('--drop', type=float, default=None, help='segundo em que a trilha explode')
    ap.add_argument('--descricao-drop', default='', help='como é a parte depois do drop')
    ap.add_argument('--bpm', type=int, default=None)
    ap.add_argument('--semente', type=int, default=7)
    ap.add_argument('--passos', type=int, default=8)
    a = ap.parse_args()
    try:
        r = gerar(a.descricao, a.saida, a.segundos, a.drop, a.descricao_drop, a.bpm, a.semente, a.passos)
    except ErroLegivel as e:
        print(json.dumps(e.como_json(), ensure_ascii=False))
        return 0
    print(json.dumps(r, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
