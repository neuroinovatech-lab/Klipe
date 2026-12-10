#!/usr/bin/env python3
"""sintetizar_sfx.py — efeito sonoro por SÍNTESE, sem modelo de IA.

Boa parte do que falta numa biblioteca de SFX não precisa de rede neural:
whoosh é ruído com filtro andando, impacto é um grave despencando com um
transiente por cima, bipe de erro são duas notas quadradas. É DSP de poucas
linhas, e por isso mora DENTRO do Klipe:

  - nada pra baixar: só numpy, que o editor já usa
  - instantâneo: milissegundos, não 30 s de carga de modelo
  - repetível: mesma semente, mesmo som
  - sem dúvida de licença: nasce de fórmula, não de dataset

O que síntese NÃO faz é som do mundo (porta rangendo, passo no cascalho,
vidro quebrando). Isso é gravação ou modelo.

    python tools/sintetizar_sfx.py --lista
    python tools/sintetizar_sfx.py coracao --saida coracao.wav --duracao 4
    python tools/sintetizar_sfx.py --lista --json      (o que o servidor lê)

Saída: WAV 48 kHz, 16 bits, estéreo — o que o ffmpeg do Klipe já consome.
Com --json, imprime uma linha JSON com o resultado (ok, arquivo, segundos).
"""
from __future__ import annotations

import argparse
import json
import math
import wave
from pathlib import Path

import numpy as np

TAXA = 48000
DUR_MIN, DUR_MAX = 0.05, 30.0


# ── blocos ───────────────────────────────────────────────────────────────
def _t(dur):
    return np.linspace(0, dur, int(TAXA * dur), endpoint=False, dtype=np.float32)


def _ruido(dur, rng):
    return rng.standard_normal(int(TAXA * dur)).astype(np.float32)


def _env(n, ataque=0.01, decai=0.3, sustenta=0.0, solta=0.2):
    """ADSR simples. Sem envelope todo som começa e acaba num estalo — a
    descontinuidade na borda vira clique audível."""
    a, d, s = int(n * ataque), int(n * decai), int(n * solta)
    m = max(0, n - a - d - s)
    return np.concatenate([
        np.linspace(0, 1, a, dtype=np.float32),
        np.linspace(1, sustenta, d, dtype=np.float32),
        np.full(m, sustenta, dtype=np.float32),
        np.linspace(sustenta, 0, s, dtype=np.float32),
    ])[:n]


def _passa_baixa(x, corte_hz):
    """Um polo. `corte_hz` pode ser array — é isso que faz o filtro ANDAR,
    que é o gesto do whoosh e do riser."""
    corte = np.atleast_1d(np.asarray(corte_hz, dtype=np.float32))
    if corte.size == 1:
        corte = np.full(x.size, corte[0], dtype=np.float32)
    alfa = 1.0 - np.exp(-2.0 * math.pi * np.clip(corte, 5, TAXA / 2 - 100) / TAXA)
    y = np.empty_like(x)
    ant = 0.0
    for i in range(x.size):          # explícito de propósito: o coeficiente
        ant += alfa[i] * (x[i] - ant)   # muda a cada amostra
        y[i] = ant
    return y


def _passa_alta(x, corte_hz):
    return (x - _passa_baixa(x, corte_hz)).astype(np.float32)


def _passa_banda(x, baixo, alto):
    return _passa_baixa(_passa_alta(x, baixo), alto)


def _normalizar(x, pico=0.89):
    m = float(np.max(np.abs(x))) or 1.0
    return (x / m * pico).astype(np.float32)


def _seno_varrendo(f_hz):
    """Senóide cuja frequência muda amostra a amostra (fase integrada)."""
    return np.sin(2 * math.pi * np.cumsum(f_hz) / TAXA).astype(np.float32)


def _colar(destino, pedaco, inicio):
    """Soma `pedaco` em `destino` a partir da amostra `inicio`, cortando o que
    passar do fim."""
    if inicio >= destino.size:
        return
    fim = min(destino.size, inicio + pedaco.size)
    destino[inicio:fim] += pedaco[:fim - inicio]


# ── receitas que já existiam ─────────────────────────────────────────────
def whoosh(dur=1.1, rng=None):
    """Ruído com o filtro subindo e descendo: o ar passando."""
    n = int(TAXA * dur)
    varre = 400 + 5200 * np.sin(np.linspace(0, math.pi, n)) ** 1.6
    x = _passa_baixa(_ruido(dur, rng), varre)
    return x * _env(n, 0.18, 0.32, 0.55, 0.42)


def impacto(dur=0.9, rng=None):
    """Golpe grave com transiente por cima. O grave dá o peso, o ruído dá o
    ataque — sozinho, o grave soa como zumbido."""
    t = _t(dur)
    corpo = _seno_varrendo(150 * np.exp(-t * 9) + 42) * np.exp(-t * 5.5)
    batida = _passa_baixa(_ruido(dur, rng), 2600) * np.exp(-t * 42)
    return corpo * 0.85 + batida * 0.45


def riser(dur=2.2, rng=None):
    """Altura e volume subindo juntos. Sobe até o fim e corta — a expectativa
    mora no corte, não na subida."""
    n = int(TAXA * dur)
    p = np.linspace(0, 1, n, dtype=np.float32)
    x = _passa_baixa(_ruido(dur, rng), 300 + 7000 * p ** 2.2)
    tom = _seno_varrendo(220 + 900 * p ** 2) * 0.22
    return (x + tom) * (p ** 1.7)


def bass_drop(dur=1.8, rng=None):
    """Varredura descendo. O oposto do riser: fecha em vez de abrir."""
    n = int(TAXA * dur)
    t = _t(dur)
    x = np.tanh(_seno_varrendo(200 * np.exp(-t * 1.9) + 30) * 1.9)  # satura: corpo em caixinha
    return x * _env(n, 0.02, 0.25, 0.6, 0.5)


def ambiente(dur=6.0, rng=None):
    """Ruído de sala: grave, sem forma, quase inaudível sozinho. Tira o
    silêncio digital, que é o que denuncia corte."""
    x = _passa_baixa(_ruido(dur, rng), 420)
    lento = _passa_baixa(_ruido(dur, rng), 2.0)      # respiração da sala
    return x * (0.7 + 0.3 * _normalizar(lento, 1.0))


def click(dur=0.09, rng=None):
    """Marcador curto. Duas senóides e um transiente."""
    t = _t(dur)
    x = (np.sin(2 * math.pi * 1900 * t) * 0.5
         + np.sin(2 * math.pi * 3300 * t) * 0.3
         + _ruido(dur, rng) * 0.25)
    return x.astype(np.float32) * np.exp(-t * 60)


# ── receitas novas ───────────────────────────────────────────────────────
def coracao(dur=4.0, rng=None):
    """Batida de coração acelerando: 'tum-tum' grave, de 92 a 128 bpm.

    Cada batida são duas pancadas — a primeira (o 'tum' maior) e a segunda,
    mais curta e mais aguda, ~0,23 s depois. Cada pancada é um grave com a
    altura caindo (o mesmo gesto do impacto, só que muito mais curto) e um
    pouco de ruído abafado: sem ele vira um bipe grave, não um coração."""
    n = int(TAXA * dur)
    x = np.zeros(n, dtype=np.float32)

    def pancada(f0, f1, amp, comp):
        tt = _t(comp)
        corpo = _seno_varrendo(f1 + (f0 - f1) * np.exp(-tt * 28)) * np.exp(-tt * 16)
        abafado = _passa_baixa(_ruido(comp, rng), 180) * np.exp(-tt * 40) * 1.6
        return (corpo + abafado) * amp

    tum, tam = pancada(78, 44, 1.0, 0.22), pancada(92, 52, 0.72, 0.16)
    t0 = 0.05
    while t0 < dur:
        bpm = 92 + 36 * (t0 / dur)              # acelera: é a tensão
        _colar(x, tum, int(t0 * TAXA))
        _colar(x, tam, int((t0 + 0.23) * TAXA))
        t0 += 60.0 / bpm
    return np.tanh(x * 1.4) * _env(n, 0.0, 0.0, 1.0, 0.04)


def tremor(dur=4.0, rng=None):
    """Tremor de terra / pedra rachando: ronco sub-grave que oscila, com
    estalos de rocha espalhados.

    O ronco é ruído passado num filtro bem baixo mais uma senóide de 34 Hz,
    com a intensidade ondulando devagar (o chão não treme parelho). Os estalos
    são rajadas curtas de ruído na faixa média — é o que diz 'pedra' em vez
    de 'trovão distante'."""
    n = int(TAXA * dur)
    t = _t(dur)
    ronco = _passa_baixa(_ruido(dur, rng), 75) * 3.2
    sub = np.sin(2 * math.pi * 34 * t).astype(np.float32) * 0.5
    onda = 0.55 + 0.45 * _normalizar(_passa_baixa(_ruido(dur, rng), 1.6), 1.0)
    x = (ronco + sub) * onda

    for _ in range(int(dur * 5)):               # ~5 estalos por segundo
        ini = int(rng.uniform(0.15, 0.95) * n)
        comp = rng.uniform(0.03, 0.09)
        tt = _t(comp)
        estalo = _passa_banda(_ruido(comp, rng), 220, 1400) * np.exp(-tt * 55)
        _colar(x, estalo * rng.uniform(0.35, 0.9), ini)

    return np.tanh(x * 1.6) * _env(n, 0.08, 0.0, 1.0, 0.25)


def curto_circuito(dur=1.6, rng=None):
    """Curto-circuito: zumbido elétrico de 60 Hz picotado por faíscas.

    O zumbido é uma onda quadrada de 60 Hz (rica em harmônicos — é por isso
    que soa elétrica e não um tom limpo), filtrada na faixa média. Ela liga e
    desliga em pedaços aleatórios de 8 a 60 ms, mais denso no começo, e cada
    religada vem com um estalo agudo: a faísca."""
    n = int(TAXA * dur)
    t = _t(dur)
    quadrada = np.sign(np.sin(2 * math.pi * 60 * t)).astype(np.float32)
    zumbido = _passa_banda(quadrada + _ruido(dur, rng) * 0.25, 120, 3200)

    porta = np.zeros(n, dtype=np.float32)
    faiscas = np.zeros(n, dtype=np.float32)
    i = 0
    while i < n:
        p = i / n
        ligado = int(rng.uniform(0.008, 0.06) * TAXA)
        desligado = int(rng.uniform(0.004, 0.03 + 0.12 * p) * TAXA)   # rareia no fim
        porta[i:i + ligado] = rng.uniform(0.5, 1.0)
        comp = 0.012
        tt = _t(comp)
        _colar(faiscas, _passa_alta(_ruido(comp, rng), 2500) * np.exp(-tt * 300) * 1.8, i)
        i += ligado + desligado
    porta = _passa_baixa(porta, 900)            # sem isso cada borda é um clique duro
    return (zumbido * porta + faiscas) * _env(n, 0.0, 0.0, 1.0, 0.12)


def bipe_erro(dur=0.55, rng=None):
    """Bipe de erro digital: duas notas quadradas descendo (Sol5 → Dó5).

    Quadrada porque é o timbre de 'máquina'; filtrada a 4 kHz para não
    arranhar. Cada nota tem ataque e soltura de 4 ms — sem isso estala."""
    n = int(TAXA * dur)
    x = np.zeros(n, dtype=np.float32)
    nota = 0.16
    for k, f in enumerate((784.0, 523.25)):
        tt = _t(nota)
        q = np.sign(np.sin(2 * math.pi * f * tt)).astype(np.float32)
        q = _passa_baixa(q, 4000) * _env(tt.size, 0.025, 0.0, 1.0, 0.025)
        _colar(x, q, int((0.02 + k * (nota + 0.05)) * TAXA))
    return x


def laser_carga(dur=2.0, rng=None):
    """Arma de plasma carregando e disparando.

    Carga (85% do tempo): dente-de-serra subindo de 110 Hz a 1,6 kHz em curva
    exponencial, com vibrato cada vez mais rápido e volume subindo — a mesma
    lógica do riser, mas tonal e 'eletrônica'. Disparo: um chirp descendo de
    3 kHz a 180 Hz em 90 ms com ruído, que é o 'zap'."""
    n = int(TAXA * dur)
    nc = int(n * 0.85)
    p = np.linspace(0, 1, nc, dtype=np.float32)
    vib = np.sin(2 * math.pi * np.cumsum(6 + 34 * p ** 2) / TAXA) * (0.02 + 0.05 * p)
    f = (110 * (1600 / 110) ** p) * (1 + vib)
    fase = np.cumsum(f) / TAXA
    serra = (2 * (fase - np.floor(fase + 0.5))).astype(np.float32)
    carga = _passa_baixa(serra, 600 + 6000 * p ** 1.5) * (0.15 + 0.85 * p ** 1.8)

    zap_dur = 0.09
    tz = _t(zap_dur)
    zap = (_seno_varrendo(180 + 2820 * np.exp(-tz * 45))
           + _passa_alta(_ruido(zap_dur, rng), 1500) * 0.5) * np.exp(-tz * 22) * 1.3

    x = np.zeros(n, dtype=np.float32)
    x[:nc] = carga
    _colar(x, zap, nc)
    return np.tanh(x * 1.3)


def glitch(dur=0.8, rng=None):
    """Glitch digital: picotado, repetido, reduzido em bits.

    Parte de uma fonte rica (tons + ruído) e corta em pedaços de 15–60 ms.
    Cada pedaço pode repetir (o 'gaguejo'), sair de trás pra frente, perder
    bits (quantização grosseira) ou amostras (sample-and-hold) — os defeitos
    que o ouvido reconhece como 'digital quebrando'."""
    n = int(TAXA * dur)
    t = _t(dur)
    fonte = (np.sin(2 * math.pi * 330 * t) * 0.4 + np.sin(2 * math.pi * 1240 * t) * 0.3
             + _passa_alta(_ruido(dur, rng), 800) * 0.6).astype(np.float32)
    x = np.zeros(n, dtype=np.float32)
    i = 0
    while i < n:
        comp = int(rng.uniform(0.015, 0.06) * TAXA)
        ini = int(rng.uniform(0, max(1, n - comp)))
        pedaco = fonte[ini:ini + comp].copy()
        if rng.random() < 0.35:
            pedaco = pedaco[::-1].copy()
        if rng.random() < 0.6:                  # perde bits
            niveis = 2 ** int(rng.integers(2, 6))
            pedaco = np.round(pedaco * niveis) / niveis
        if rng.random() < 0.5:                  # perde amostras
            passo = int(rng.integers(4, 14))
            pedaco = np.repeat(pedaco[::passo], passo)[:comp]
        mudo = rng.random() < 0.12              # um buraco de silêncio curto
        if mudo:
            pedaco[:] = 0
        bordas = _env(pedaco.size, 0.04, 0.0, 1.0, 0.04)
        # buraco não gagueja: repetido 3x virava um apagão de 180 ms, que o
        # ouvido lê como 'o áudio caiu', não como glitch
        for _ in range(1 if mudo else int(rng.integers(1, 4))):      # gaguejo
            _colar(x, pedaco * bordas, i)
            i += pedaco.size
            if i >= n:
                break
    return x


def estatica(dur=3.0, rng=None):
    """Estática de TV fora do ar: chiado largo, estalinhos e um fio de 60 Hz.

    O chiado é ruído branco tirando o extremo grave e o extremo agudo (TV
    antiga não reproduz nenhum dos dois). Os estalos esparsos e o zumbido de
    rede bem baixinho é o que separa 'TV' de 'ruído de teste'."""
    n = int(TAXA * dur)
    t = _t(dur)
    chiado = _passa_banda(_ruido(dur, rng), 250, 9000)
    flutua = 0.85 + 0.15 * _normalizar(_passa_baixa(_ruido(dur, rng), 8.0), 1.0)
    zumbido = (np.sin(2 * math.pi * 60 * t) + 0.5 * np.sin(2 * math.pi * 120 * t)).astype(np.float32) * 0.06
    estalos = np.zeros(n, dtype=np.float32)
    for _ in range(int(dur * 14)):
        estalos[int(rng.uniform(0, n - 1))] = rng.uniform(1.5, 3.5) * rng.choice((-1, 1))
    estalos = _passa_baixa(estalos, 5000)
    return (chiado * flutua + zumbido + estalos) * _env(n, 0.01, 0.0, 1.0, 0.05)


RECEITAS = {
    "whoosh":         (whoosh,         1.1,  "transição de ar, sobe e desce"),
    "impacto":        (impacto,        0.9,  "golpe grave com ataque"),
    "riser":          (riser,          2.2,  "tensão subindo até cortar"),
    "bass_drop":      (bass_drop,      1.8,  "varredura grave descendo"),
    "ambiente":       (ambiente,       6.0,  "ruído de sala, tira o silêncio digital"),
    "click":          (click,          0.09, "marcador curto"),
    "coracao":        (coracao,        4.0,  "batida de coração acelerando"),
    "tremor":         (tremor,         4.0,  "terremoto / pedra rachando"),
    "curto_circuito": (curto_circuito, 1.6,  "zumbido elétrico picotado com faíscas"),
    "bipe_erro":      (bipe_erro,      0.55, "bipe de erro digital, duas notas descendo"),
    "laser_carga":    (laser_carga,    2.0,  "plasma carregando e disparando"),
    "glitch":         (glitch,         0.8,  "digital picotado, gaguejando"),
    "estatica":       (estatica,       3.0,  "estática de TV fora do ar"),
}


def sintetizar(receita: str, duracao: float | None = None, semente: int = 7) -> np.ndarray:
    fn, padrao, _ = RECEITAS[receita]
    dur = padrao if duracao is None else float(duracao)
    dur = min(DUR_MAX, max(DUR_MIN, dur))
    return fn(dur=dur, rng=np.random.default_rng(int(semente)))


def gravar(caminho: Path, x: np.ndarray):
    """WAV pelo `wave` da biblioteca padrão — sem soundfile, sem dependência
    a mais. 16 bits estéreo."""
    x = _normalizar(np.nan_to_num(x))
    i16 = (x * 32767).astype("<i2")
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(caminho), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(TAXA)
        w.writeframes(np.repeat(i16[:, None], 2, axis=1).tobytes())


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("receita", nargs="?", choices=list(RECEITAS))
    ap.add_argument("--saida", default=None)
    ap.add_argument("--duracao", type=float, default=None)
    ap.add_argument("--semente", type=int, default=7)
    ap.add_argument("--lista", action="store_true")
    ap.add_argument("--json", action="store_true", help="resposta em uma linha JSON")
    a = ap.parse_args()

    if a.lista or not a.receita:
        if a.json:
            print(json.dumps({nome: {"segundos": pad, "descricao": d}
                              for nome, (_, pad, d) in RECEITAS.items()}, ensure_ascii=False))
        else:
            for nome, (_, pad, d) in RECEITAS.items():
                print(f"  {nome:<15} {pad:>5.2f}s  {d}")
        return 0

    x = sintetizar(a.receita, a.duracao, a.semente)
    saida = Path(a.saida) if a.saida else Path(f"{a.receita}.wav")
    gravar(saida, x)
    if a.json:
        print(json.dumps({"ok": True, "arquivo": str(saida), "receita": a.receita,
                          "semente": a.semente, "segundos": round(x.size / TAXA, 3)},
                         ensure_ascii=False))
    else:
        print(f"{saida}  {x.size / TAXA:.2f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
