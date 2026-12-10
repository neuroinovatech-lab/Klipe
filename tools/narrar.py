#!/usr/bin/env python3
"""narrar.py — narração em português a partir de texto, com voz clonada ou pronta.

Roda com o python de .venv-voz (tools/setup_voz.py), NÃO com o do editor.

    narrar.py --texto "..." --saida narracao.wav --modo clone \
              --ref-audio minha_voz.wav --ref-texto "o que eu falei na gravação"
    narrar.py --texto "..." --saida narracao.wav --modo pronta --voz Ryan

── CLONE ────────────────────────────────────────────────────────────────
Qwen3-TTS-12Hz-0.6B-Base. Precisa de ~3–15 s de áudio limpo da voz e do texto
EXATO do que é falado nele — é o texto que alinha o timbre. Só clone a sua voz
ou a de quem autorizou.

── PRONTA ───────────────────────────────────────────────────────────────
Qwen3-TTS-12Hz-0.6B-CustomVoice. Nenhuma das vozes é nativa de português
(são de chinês, inglês, japonês e coreano); falam português com sotaque.

── FRASE A FRASE, EM LOTE ───────────────────────────────────────────────
O texto é dividido em frases e cada uma é gerada separada, com a MESMA
impressão de voz (calculada uma vez). Gerar um parágrafo inteiro de uma vez
faz o modelo derivar o timbre no meio. As frases vão para a placa em lotes
de até 8: o gargalo é o custo fixo de cada passo (~22 ms), não a conta, e o
lote divide esse custo — medido em 2026-12 numa RTX 5070: 3 frases uma a
uma, 54,8 s; as mesmas 3 num lote, 20,7 s. Depois são emendadas com uma
pausa curta.

Saída: a última linha do stdout é um JSON. Falha prevista sai como
{"ok": false, "erro", "detalhe", "comofazer"} com código 0.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import time
from pathlib import Path

# Tudo local: os modelos estão em models/voz. Sem isso a biblioteca consulta
# o Hugging Face a cada carga e, sem internet, demora até desistir.
os.environ.setdefault('HF_HUB_OFFLINE', '1')
os.environ.setdefault('TRANSFORMERS_OFFLINE', '1')

ROOT = Path(__file__).resolve().parents[1]
MODELOS = ROOT / 'models' / 'voz'
PAUSA_S = 0.22
LOTE = 8


class ErroLegivel(Exception):
    def __init__(self, msg, detalhe='', comofazer=''):
        super().__init__(msg)
        self.msg, self.detalhe, self.comofazer = msg, detalhe, comofazer

    def como_json(self):
        return {'ok': False, 'erro': self.msg, 'detalhe': self.detalhe, 'comofazer': self.comofazer}


def dividir(texto: str, limite: int = 220) -> list[str]:
    """Quebra em frases pela pontuação; frase longa demais é quebrada na
    vírgula mais próxima do meio, para não passar de `limite` caracteres."""
    partes = [p.strip() for p in re.split(r'(?<=[.!?;…])\s+', texto.strip()) if p.strip()]
    saida = []
    for p in partes:
        while len(p) > limite:
            corte = p.rfind(',', 0, limite)
            corte = corte if corte > limite // 3 else p.rfind(' ', 0, limite)
            corte = corte if corte > 0 else limite
            saida.append(p[:corte + 1].strip())
            p = p[corte + 1:].strip()
        if p:
            saida.append(p)
    return saida


def narrar(texto, saida, modo='clone', ref_audio=None, ref_texto=None, voz='Ryan',
           instrucao=None, semente=7):
    try:
        import numpy as np
        import soundfile as sf
        import torch
        from qwen_tts import Qwen3TTSModel
    except Exception as e:
        raise ErroLegivel('a narração não está instalada neste ambiente.',
                          detalhe=str(e).strip().split('\n')[-1],
                          comofazer='Rode uma vez:\n  python tools/setup_voz.py\n'
                                    'Ele cria .venv-voz e baixa os modelos (~4 GB).')
    pasta = MODELOS / ('Qwen3-TTS-12Hz-0.6B-Base' if modo == 'clone' else 'Qwen3-TTS-12Hz-0.6B-CustomVoice')
    if not pasta.is_dir():
        raise ErroLegivel('o modelo de voz não foi baixado.', detalhe=f'não achei {pasta}',
                          comofazer='Rode: python tools/setup_voz.py')
    if modo == 'clone' and not (ref_audio and ref_texto):
        raise ErroLegivel('para clonar é preciso o áudio de referência e o texto falado nele.')
    frases = dividir(texto)
    if not frases:
        raise ErroLegivel('o texto está vazio.')

    cuda = torch.cuda.is_available()
    torch.manual_seed(int(semente))
    t0 = time.time()
    modelo = Qwen3TTSModel.from_pretrained(str(pasta), device_map='cuda:0' if cuda else 'cpu',
                                           dtype=torch.bfloat16 if cuda else torch.float32,
                                           attn_implementation='sdpa')
    idiomas = modelo.model.get_supported_languages() or []
    lingua = next((l for l in idiomas if str(l).lower().startswith('portug')), 'Portuguese')
    if modo == 'pronta':
        vozes = modelo.model.get_supported_speakers() or []
        alvo = next((v for v in vozes if str(v).lower() == str(voz).lower()), None)
        if vozes and alvo is None:
            raise ErroLegivel(f'a voz "{voz}" não existe.', detalhe='vozes: ' + ', '.join(map(str, vozes)))
        voz = alvo or voz
    carga = time.time() - t0

    t1 = time.time()
    if cuda:
        torch.cuda.reset_peak_memory_stats()
    pedacos, taxa = [], None
    if modo == 'clone':
        impressao = modelo.create_voice_clone_prompt(ref_audio=str(ref_audio), ref_text=ref_texto)
        impressao = impressao if isinstance(impressao, list) else [impressao]
    for a in range(0, len(frases), LOTE):
        lote = frases[a:a + LOTE]
        n = len(lote)
        if modo == 'clone':
            wavs, sr = modelo.generate_voice_clone(text=lote, language=[lingua] * n,
                                                   voice_clone_prompt=impressao[:1] * n)
        else:
            wavs, sr = modelo.generate_custom_voice(text=lote, speaker=[voz] * n, language=[lingua] * n,
                                                    instruct=[instrucao] * n if instrucao else None)
        taxa = sr
        for w in wavs:
            pedacos.append(np.asarray(w, dtype=np.float32).reshape(-1))
            pedacos.append(np.zeros(int(sr * PAUSA_S), dtype=np.float32))
        print(json.dumps({'progresso': round(min(1.0, (a + n) / len(frases)), 3)}), flush=True)
    audio = np.concatenate(pedacos[:-1])
    geracao = time.time() - t1
    pico = torch.cuda.max_memory_allocated() / 2**30 if cuda else 0.0

    saida = Path(saida)
    saida.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(saida), audio, taxa)
    del modelo
    if cuda:
        torch.cuda.empty_cache()
    return {'ok': True, 'arquivo': str(saida), 'segundos': round(audio.size / taxa, 3), 'taxa': taxa,
            'frases': len(frases), 'modo': modo, 'dispositivo': 'cuda' if cuda else 'cpu',
            'carga_s': round(carga, 1), 'geracao_s': round(geracao, 1), 'vram_pico_gb': round(pico, 2)}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--texto', required=True)
    ap.add_argument('--saida', required=True)
    ap.add_argument('--modo', choices=['clone', 'pronta'], default='clone')
    ap.add_argument('--ref-audio')
    ap.add_argument('--ref-texto')
    ap.add_argument('--voz', default='Ryan')
    ap.add_argument('--instrucao')
    ap.add_argument('--semente', type=int, default=7)
    a = ap.parse_args()
    try:
        r = narrar(a.texto, a.saida, a.modo, a.ref_audio, a.ref_texto, a.voz, a.instrucao, a.semente)
    except ErroLegivel as e:
        print(json.dumps(e.como_json(), ensure_ascii=False))
        return 0
    print(json.dumps(r, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
