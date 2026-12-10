"""
fonte.py — o video e a mascara da pessoa por tras de um efeito.

Um efeito cobre um trecho do video principal (de `inicio` ate `inicio + dur`).
Aqui moram a leitura desses quadros (em sequencia, que e como o render pede) e
as analises que alguns efeitos precisam do trecho inteiro: centro da cabeca,
rastreio de movimento, fundo limpo sem a pessoa, miniaturas e forma de onda.
Tudo preguicoso: o efeito que nao usa, nao paga.
"""
from __future__ import annotations

import os
import subprocess
import threading
from functools import cached_property
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from ..ffbin import ffmpeg as _ffmpeg
from .comum import H, PUBLICO, W, img_np, impar

FF = _ffmpeg()
# subprocess sem janela de console piscando no Windows
_SEM_JANELA = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# resolucao da analise (1/4 do quadro logico): centro da cabeca, contorno, rastreio
AW, AH = 270, 480


def caminho(rel: str | None) -> Path | None:
    if not rel:
        return None
    p = Path(str(rel))
    if not p.is_absolute():
        p = PUBLICO / str(rel).lstrip("/\\")
    return p if p.is_file() else None


def _filtro(w, h, fps=None):
    f = f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"
    return (f"fps={fps}," + f) if fps else f


# Como cada arquivo de recorte da pessoa guarda a mascara:
#   "cinza": preto e branco (mascara.mp4 na pasta do projeto)
#   "lado":  o "Remover fundo" do Klipe (MediaPipe): cor | mascara lado a lado
#   "alfa":  WebM VP9 com transparencia (o antigo "Gerar Mask RVM")
def modo_de(arq) -> str:
    return "alfa" if arq is not None and str(arq).lower().endswith(".webm") else "cinza"


def _entrada(arq, modo):
    # o decodificador nativo de VP9 do ffmpeg joga o alfa fora; so o libvpx le
    return (["-c:v", "libvpx-vp9"] if modo == "alfa" else []) + ["-i", str(arq)]


def _pre(modo):
    return {"alfa": "alphaextract,", "lado": "crop=iw/2:ih:iw/2:0,"}.get(modo or "", "")


def ler_tudo(arq, w, h, fmt="rgb24", ss=None, t=None, fps=None, modo=None):
    cmd = [FF, "-v", "error"]
    if ss is not None:
        cmd += ["-ss", f"{max(0.0, ss):.4f}"]
    cmd += _entrada(arq, modo)
    if t is not None:
        cmd += ["-t", f"{t:.4f}"]
    vf = _pre(modo) + _filtro(w, h, fps)
    cmd += ["-vf", vf, "-an", "-f", "rawvideo", "-pix_fmt", fmt, "-"]
    b = subprocess.run(cmd, capture_output=True, creationflags=_SEM_JANELA).stdout
    nc = 3 if fmt == "rgb24" else 1
    n = len(b) // (w * h * nc)
    a = np.frombuffer(b[: n * w * h * nc], np.uint8)
    return a.reshape((n, h, w, nc) if nc > 1 else (n, h, w))


class Leitor:
    """Quadros de um arquivo a partir de um segundo, lidos em sequencia.

    Pedir o quadro seguinte custa uma leitura; pular pra tras (ou muito pra
    frente) reabre o ffmpeg no ponto certo. Acabou o arquivo, repete o ultimo.
    """

    def __init__(self, arq: Path, w: int, h: int, fmt: str, inicio: float, fps: float,
                 modo: str | None = None, pula: int = 0, repete: bool = True):
        self.arq, self.w, self.h, self.fmt = arq, w, h, fmt
        self.inicio, self.fps = inicio, fps
        # modo: como o arquivo guarda a mascara (ver modo_de). pula: quadros
        # vazios antes do arquivo comecar (recorte so de um trecho).
        # repete=False: depois do fim vem vazio, nao o ultimo quadro de novo.
        self.modo, self.pula, self.repete = modo, max(0, int(pula)), repete
        self.nc = 3 if fmt == "rgb24" else 1
        self.p = None
        self.prox = 0
        self.ultimo = None

    def _abrir(self, f):
        self.fechar()
        ss = self.inicio + f / self.fps
        self.p = subprocess.Popen(
            [FF, "-v", "error", "-ss", f"{max(0.0, ss):.4f}", *_entrada(self.arq, self.modo),
             "-vf", _pre(self.modo) + _filtro(self.w, self.h, self.fps),
             "-an", "-f", "rawvideo", "-pix_fmt", self.fmt, "-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=_SEM_JANELA)
        self.prox = f

    def _ler(self):
        n = self.w * self.h * self.nc
        b = self.p.stdout.read(n) if self.p else b""
        if len(b) == n:
            a = np.frombuffer(b, np.uint8)
            self.ultimo = a.reshape((self.h, self.w, self.nc) if self.nc > 1 else (self.h, self.w))
        elif not self.repete:
            self.prox += 1
            return np.zeros((self.h, self.w, self.nc) if self.nc > 1 else (self.h, self.w), np.uint8)
        elif self.ultimo is None:
            self.ultimo = np.zeros((self.h, self.w, self.nc) if self.nc > 1 else (self.h, self.w), np.uint8)
        self.prox += 1
        return self.ultimo

    def get(self, f: int):
        f = int(f) - self.pula
        if f < 0:
            return np.zeros((self.h, self.w, self.nc) if self.nc > 1 else (self.h, self.w), np.uint8)
        if self.p is None or f < self.prox or f - self.prox > 45:
            self._abrir(f)
        while self.prox < f:
            self._ler()
        return self._ler()

    def fechar(self):
        if self.p is not None:
            try:
                self.p.stdout.close()
            except Exception:
                pass
            try:
                self.p.kill()
                self.p.wait(timeout=2)
            except Exception:
                pass
            self.p = None

    def __del__(self):
        self.fechar()


class Recorte:
    """Um arquivo de recorte da pessoa e o trecho do VIDEO que ele cobre: o
    segundo 0 do arquivo e o `desde` do video; `ate` None = ate o fim."""

    def __init__(self, arq, desde=0.0, ate=None, modo=None):
        self.arq = Path(arq)
        self.desde = float(desde or 0.0)
        self.ate = None if ate is None else float(ate)
        self.modo = modo or modo_de(arq)

    def cobre(self, t: float) -> bool:
        return t >= self.desde - 1e-6 and (self.ate is None or t < self.ate - 1e-6)

    def chave(self):
        try:
            st = os.stat(self.arq)
            marca = (str(self.arq), st.st_size, int(st.st_mtime))
        except OSError:
            marca = (str(self.arq), None, None)
        return (marca, round(self.desde, 3), None if self.ate is None else round(self.ate, 3), self.modo)


class Fonte:
    def __init__(self, video: Path, recortes: list | None, inicio: float, dur: float,
                 fps: float, w: int, h: int, total: float | None = None):
        self.video = video
        # recortes da pessoa (um arquivo inteiro, ou pedacos gerados por trecho)
        self.recortes = [r if isinstance(r, Recorte) else Recorte(r) for r in (recortes or [])]
        self.mascara = self.recortes[0].arq if self.recortes else None
        self.inicio, self.dur, self.fps = float(inicio), float(dur), float(fps)
        self.w, self.h = int(w), int(h)
        self.S = self.w / W
        self.n = max(1, int(round(self.dur * self.fps)))
        self.total = float(total or 0) or None
        self._v = Leitor(video, self.w, self.h, "rgb24", self.inicio, self.fps)
        self._ms: dict = {}
        self._fotos: dict = {}
        self._extras: dict = {}
        # quem desenha segura isto: leitores sequenciais + analises preguicosas
        self.trava = threading.RLock()

    def fechar(self):
        self._v.fechar()
        for lt in self._ms.values():
            lt.fechar()
        for lt in self._extras.values():
            lt.fechar()

    # ── quadro a quadro ────────────────────────────────────────────────
    def quadro(self, f: int) -> np.ndarray:
        return self._v.get(f)

    def _leitor_m(self, i):
        if i not in self._ms:
            r = self.recortes[i]
            ini = self.inicio - r.desde
            self._ms[i] = Leitor(r.arq, self.w, self.h, "gray", max(0.0, ini), self.fps, modo=r.modo,
                                 pula=int(round(max(0.0, -ini) * self.fps)), repete=r.ate is None)
        return self._ms[i]

    def matte(self, f: int) -> np.ndarray:
        # na beirada de um recorte (arredondamento de 1 ou 2 quadros) segura o
        # vizinho em vez de piscar sem pessoa
        for d in (0, 1, -1, 2, -2, 3, -3):
            t = self.inicio + (f - d) / self.fps
            for i, r in enumerate(self.recortes):
                if r.cobre(t):
                    return self._leitor_m(i).get(f - d)
        return np.zeros((self.h, self.w), np.uint8)

    def extra(self, chave: str, rel: str | None, inicio: float, w: int, h: int):
        """Leitor de outra midia (fundo da tela verde, tela do celular)."""
        arq = caminho(rel)
        if arq is None:
            return None
        k = (chave, str(arq), round(inicio, 3), w, h)
        if k not in self._extras:
            self._extras[k] = Leitor(arq, w, h, "rgb24", inicio, self.fps)
        return self._extras[k]

    # ── analises do trecho ────────────────────────────────────────────
    @cached_property
    def m4(self) -> np.ndarray:
        """Mascara do trecho em 1/4 (270x480), um quadro por frame do efeito."""
        if self.mascara is None:
            return np.zeros((self.n, AH, AW), np.uint8)
        a, cob = self.mascaras(AW, AH, self.inicio, self.n / self.fps, self.fps)
        if not cob.any():
            return np.zeros((self.n, AH, AW), np.uint8)
        # quadro sem recorte (fim do arquivo, beirada de um pedaco) segura o
        # vizinho mais perto que tem
        idx = np.flatnonzero(cob)
        for k in np.flatnonzero(~cob):
            a[k] = a[idx[np.argmin(np.abs(idx - k))]]
        return a

    def mascaras(self, w, h, ss, t, fps):
        """Quadros da mascara no tempo do VIDEO (de `ss`, por `t` segundos) e,
        pra cada um, se algum recorte cobre aquele instante."""
        n = max(0, int(round(t * fps)))
        a = np.zeros((n, h, w), np.uint8)
        cob = np.zeros(n, bool)
        # de tras pra frente: o PRIMEIRO da lista que cobre um instante vence,
        # como em matte() (o recorte refeito entra no comeco da lista)
        for r in reversed(self.recortes):
            a0 = max(ss, r.desde)
            a1 = ss + t if r.ate is None else min(ss + t, r.ate)
            if a1 <= a0:
                continue
            k0 = int(round((a0 - ss) * fps))
            q = ler_tudo(r.arq, w, h, "gray", ss=a0 - r.desde, t=a1 - a0, fps=fps, modo=r.modo)
            k1 = min(n, k0 + len(q))
            if k1 > k0:
                a[k0:k1] = q[: k1 - k0]
                cob[k0:k1] = True
        return a, cob

    def m4f(self, f):
        return self.m4[max(0, min(self.n - 1, int(f)))]

    @cached_property
    def cabecas(self) -> np.ndarray:
        """Centro do rosto por frame, no espaco logico.

        Topo da silhueta + uma fracao da largura da cabeca: a mesma conta serve
        pro plano aberto e pro fechado (cabeca maior, centro mais abaixo).
        """
        out = []
        for f in self.m4:
            pess = f > 128
            ln = np.where(pess.any(1))[0]
            if not len(ln):
                out.append(out[-1] if out else (W / 2, 0.42 * H))
                continue
            topo = int(ln[0])
            faixa = pess[topo:topo + int(0.20 * AH)]
            ys, xs = np.nonzero(faixa)
            linha = pess[min(AH - 1, topo + 24)]
            xl = np.nonzero(linha)[0]
            larg = (xl[-1] - xl[0]) if len(xl) > 1 else 80
            larg = min(max(larg, 40), 160)
            out.append((xs.mean() * 4 + 2 if len(xs) else W / 2, (topo + 0.75 * larg) * 4))
        return np.array(out, np.float64)

    def cab(self, f):
        return self.cabecas[max(0, min(self.n - 1, int(f)))]

    @cached_property
    def camera(self) -> np.ndarray:
        """Camera que persegue a cabeca com mola (atrasa um pouco, como operador)."""
        cab = self.cabecas
        out = np.zeros_like(cab)
        pos = cab[0].copy()
        for i in range(len(cab)):
            pos += (cab[i] - pos) * 0.22
            out[i] = pos
        return out

    def cam(self, f):
        return self.camera[max(0, min(self.n - 1, int(f)))]

    def deslocamento(self, y0=0.74) -> np.ndarray:
        """Quanto a imagem andou numa faixa do quadro (correlacao de fase), por frame."""
        k = ("desl", y0)
        if k in self._fotos:
            return self._fotos[k]
        g = ler_tudo(self.video, AW, AH, "gray", ss=self.inicio, t=self.dur + 0.2, fps=self.fps).astype(np.float32)
        n = self.n
        desl = np.zeros((n, 2))
        if len(g) >= 2:
            faixa = g[:, int(y0 * AH):, :]
            jan = np.outer(np.hanning(faixa.shape[1]), np.hanning(faixa.shape[2]))
            acc = np.zeros(2)

            def para(m1, c0, p1):
                d = m1 - 2 * c0 + p1
                return 0.0 if abs(d) < 1e-9 else 0.5 * (m1 - p1) / d

            for i in range(1, min(n, len(g))):
                a = (faixa[i - 1] - faixa[i - 1].mean()) * jan
                b = (faixa[i] - faixa[i].mean()) * jan
                R = np.fft.fft2(b) * np.conj(np.fft.fft2(a))
                R /= np.abs(R) + 1e-6
                r = np.fft.ifft2(R).real
                py, px = np.unravel_index(np.argmax(r), r.shape)
                ny, nx = r.shape
                dy = para(r[(py - 1) % ny, px], r[py, px], r[(py + 1) % ny, px])
                dx = para(r[py, (px - 1) % nx], r[py, px], r[py, (px + 1) % nx])
                py = py - ny if py > ny // 2 else py
                px = px - nx if px > nx // 2 else px
                acc += (px + dx, py + dy)
                desl[i] = acc
            ult = min(n, len(g)) - 1
            desl[ult + 1:] = desl[ult]
            kk = np.array([.25, .5, .25])
            for j in range(2):
                desl[:, j] = np.convolve(np.pad(desl[:, j], 1, mode="edge"), kk, "valid")
        self._fotos[k] = desl * 4.0
        return self._fotos[k]

    def contorno(self, f, afasta=5):
        """Silhueta como caminho aberto: sobe pela esquerda, contorna a cabeca e desce pela direita."""
        m = Image.fromarray(self.m4f(f)).filter(ImageFilter.MaxFilter(2 * afasta + 1))
        a = np.asarray(m) > 120
        esq, dir_ = [], []
        for y in range(0, AH, 4):
            xs = np.nonzero(a[y])[0]
            if len(xs):
                esq.append((xs[0] * 4, y * 4))
                dir_.append((xs[-1] * 4, y * 4))
        if not esq:
            return []
        pts = np.array(esq[::-1] + dir_, np.float64)
        for _ in range(3):
            pts[1:-1] = (pts[:-2] + 2 * pts[1:-1] + pts[2:]) / 4
        return pts

    # ── imagens soltas do video ───────────────────────────────────────
    def foto(self, t: float, lw: int, lh: int):
        """Um quadro do video principal no instante `t`, como imagem do skia
        (tamanho logico lw x lh, lido na resolucao de verdade)."""
        pw, ph = max(2, int(round(lw * self.S))), max(2, int(round(lh * self.S)))
        k = ("foto", round(t, 2), pw, ph)
        if k not in self._fotos:
            a = ler_tudo(self.video, pw, ph, ss=t, t=0.08)
            self._fotos[k] = img_np(a[0] if len(a) else np.zeros((ph, pw, 3), np.uint8))
        return self._fotos[k]

    def momentos(self, n: int) -> list[float]:
        # de 15% a 92%: o comeco do video costuma ter titulo queimado na imagem
        tot = self.total or (self.inicio + self.dur)
        return list(np.linspace(tot * 0.15, tot * 0.92, n))

    def fotos(self, n: int, lw: int, lh: int, tempos=None):
        ts = list(tempos or [])[:n]
        ts += self.momentos(n)[len(ts):]
        return [self.foto(t, lw, lh) for t in ts]

    @cached_property
    def onda(self) -> np.ndarray:
        au = subprocess.run([FF, "-v", "error", "-i", str(self.video), "-ac", "1", "-ar", "12000", "-f", "f32le", "-"],
                            capture_output=True, creationflags=_SEM_JANELA).stdout
        au = np.frombuffer(au[: len(au) // 4 * 4], np.float32)
        n = 240
        if len(au) < n:
            return np.zeros(n)
        seg = len(au) // n
        rms = np.sqrt(np.array([np.mean(au[k * seg:(k + 1) * seg] ** 2) for k in range(n)]))
        return rms / (rms.max() + 1e-9)

    # ── fundo sem a pessoa ────────────────────────────────────────────
    def placa_limpa(self, fr, m, ja_dilatado=False):
        """Preenche o lugar da pessoa por push-pull (media de vizinhos cada vez mais longe)."""
        h, w = fr.shape[:2]
        S = w / W
        h2, w2 = max(8, h // 2), max(8, w // 2)
        img = np.asarray(Image.fromarray(fr).resize((w2, h2), Image.BILINEAR), np.float32)
        mm = Image.fromarray(m).resize((w2, h2), Image.BILINEAR)
        if not ja_dilatado:
            mm = mm.filter(ImageFilter.MaxFilter(impar(25 * S)))
        mm = np.asarray(mm)
        conhecido = (mm < 10).astype(np.float32)
        pir = [(img * conhecido[..., None], conhecido)]
        while pir[-1][1].shape[0] > 8 and pir[-1][1].shape[1] > 8:
            a, wt = pir[-1]
            hh, ww = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2
            a, wt = a[:hh, :ww], wt[:hh, :ww]
            pir.append((a.reshape(hh // 2, 2, ww // 2, 2, 3).sum((1, 3)), wt.reshape(hh // 2, 2, ww // 2, 2).sum((1, 3))))
        # no topo da piramide pode sobrar celula sem nenhum vizinho conhecido
        # (pessoa ocupando a largura toda embaixo): ela recebe a cor media do
        # que e conhecido, em vez de preto
        a_top, w_top = pir[-1]
        media = pir[0][0].reshape(-1, 3).sum(0) / max(float(pir[0][1].sum()), 1e-6)
        cheio = np.where(w_top[..., None] > 0, a_top / np.maximum(w_top, 1e-6)[..., None], media)
        for a, wt in pir[-2::-1]:
            up = np.asarray(Image.fromarray(np.clip(cheio, 0, 255).astype(np.uint8)).resize((a.shape[1], a.shape[0]), Image.BILINEAR), np.float32)
            val = a / np.maximum(wt, 1e-6)[..., None]
            k = np.clip(wt, 0, 1)[..., None]
            cheio = val * k + up * (1 - k)
        cheio = Image.fromarray(np.clip(cheio, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1, 3 * S)))
        cheio = np.asarray(cheio.resize((w, h), Image.BILINEAR), np.float32)
        mm_full = Image.fromarray(m)
        if not ja_dilatado:
            mm_full = mm_full.filter(ImageFilter.MaxFilter(impar(31 * S)))
        mm_full = np.asarray(mm_full.filter(ImageFilter.GaussianBlur(max(1, 6 * S))), np.float32)[..., None] / 255
        return (fr.astype(np.float32) * (1 - mm_full) + cheio * mm_full).astype(np.uint8)

    @staticmethod
    def _repetir_fachada(placa, conhecido):
        """Fundo que se repete na horizontal (fachada, muro, cerca): o buraco
        da pessoa e preenchido com o mesmo fundo um periodo pro lado, entao
        continua tendo janela onde tem janela. Sem periodo claro, nao faz nada
        (o push-pull resolve)."""
        h, w = conhecido.shape
        cinza = placa.mean(-1)
        linhas_ok = np.where(conhecido.all(1))[0]
        if len(linhas_ok) < max(8, h // 20):
            return placa, conhecido
        amostra = cinza[linhas_ok[:: max(1, len(linhas_ok) // 80)]]
        amostra = amostra - amostra.mean(1, keepdims=True)
        F = np.fft.rfft(amostra, n=2 * w, axis=1)
        ac = np.fft.irfft(F * np.conj(F), axis=1)[:, :w].mean(0)
        if ac[0] <= 1e-6:
            return placa, conhecido
        # normalizada pela sobreposicao: sem isso o pico de uma fachada real
        # (perspectiva, janelas um pouco diferentes) caia abaixo do limiar
        ac = (ac / ac[0]) * w / np.maximum(np.arange(w, 0, -1), 1)
        lo, hi = int(0.12 * w), int(0.6 * w)
        if hi <= lo + 2:
            return placa, conhecido
        P = lo + int(np.argmax(ac[lo:hi]))
        if ac[P] < 0.15:
            return placa, conhecido
        out = placa.copy()
        feito = conhecido.copy()
        xs = np.arange(w)
        for k in (1, -1, 2, -2, 3, -3):
            d = k * P
            src = xs - d
            valido = (src >= 0) & (src < w)
            if not valido.any():
                continue
            srcc = np.clip(src, 0, w - 1)
            pode = (~feito) & conhecido[:, srcc] & valido[None, :]
            if pode.any():
                out[pode] = placa[:, srcc][pode]
                feito |= pode
        # sobra faixa estreita quando o buraco e mais largo que o periodo (os
        # dois vizinhos x-P e x+P caem dentro da pessoa): interpola na
        # horizontal, linha a linha, entre o que ficou dos dois lados
        larg_max = max(8, int(0.15 * w))
        # Cor de PAREDE de cada linha: mediana do que e real nela, suavizada na
        # vertical. Interpolar so entre as duas beiradas puxava o escuro do
        # caixilho da janela e deixava mancha escura do lado da cabeca (visto
        # na vertigem do demo); no meio da faixa vale a parede, que numa
        # fachada parece uma pilastra a mais.
        parede = np.zeros((h, 3), np.float32)
        tem = np.zeros(h, bool)
        for y in range(h):
            if conhecido[y].sum() >= 8:
                parede[y] = np.median(placa[y][conhecido[y]], axis=0)
                tem[y] = True
        if tem.any():
            ys = np.arange(h)
            for ch in range(3):
                parede[:, ch] = np.interp(ys, ys[tem], parede[tem, ch])
            k = max(3, h // 32)
            ker = np.ones(k, np.float32) / k
            for ch in range(3):
                parede[:, ch] = np.convolve(np.pad(parede[:, ch], (k // 2, k - 1 - k // 2), mode="edge"), ker, "valid")
        for y in range(h):
            linha = feito[y]
            if linha.all() or not linha.any():
                continue
            buraco = ~linha
            d = np.diff(np.concatenate(([0], buraco.astype(np.int8), [0])))
            ini, fim = np.where(d == 1)[0], np.where(d == -1)[0]
            for a0, a1 in zip(ini, fim):
                if a0 == 0 or a1 >= w or a1 - a0 > larg_max:
                    continue
                esq, dir_ = out[y, a0 - 1], out[y, a1]
                t = (np.arange(a0, a1) - (a0 - 1)) / float(a1 - (a0 - 1))
                borda = esq[None, :] * (1 - t[:, None]) + dir_[None, :] * t[:, None]
                peso = np.sin(np.pi * t)[:, None] ** 0.6 if tem.any() else np.zeros((len(t), 1), np.float32)
                out[y, a0:a1] = borda * (1 - peso) + parede[y][None, :] * peso
                feito[y, a0:a1] = True
        return out, feito

    @cached_property
    def placa(self) -> np.ndarray:
        """Fundo limpo: com a camera parada, cada pedaco do fundo aparece em algum
        quadro em que a pessoa nao esta na frente. Usa o trecho e um pouco antes e
        depois, mas so os quadros do MESMO plano (corte, flash ou punch-in ficam de
        fora). Duas passadas: a segunda joga fora o pixel que destoa da media (mao
        borrada, beirada de cabelo que a mascara nao pegou) — era isso que deixava
        uma mancha escura em volta da cabeca. O que nunca aparece vira push-pull.
        Calculado em ate 540 de largura: o fundo ja e desfocado e o efeito ainda
        borra; em resolucao cheia custaria 4x a memoria sem ganho visivel."""
        margem = 2.5
        t0 = max(0.0, self.inicio - margem)
        t1 = self.inicio + self.dur + margem
        if self.total:
            t1 = min(t1, self.total)
        aw = min(self.w, 540)
        ah = max(2, int(round(aw * self.h / self.w)) // 2 * 2)
        fps_a = 10
        vids = ler_tudo(self.video, aw, ah, ss=t0, t=t1 - t0, fps=fps_a)
        if self.recortes:
            mats, cob = self.mascaras(AW, AH, t0, len(vids) / fps_a, fps_a)
        else:
            mats, cob = np.zeros((len(vids), AH, AW), np.uint8), np.ones(len(vids), bool)
        n = min(len(vids), len(mats))
        if n == 0:
            return self.quadro(0).copy()
        k_ref = min(n - 1, int((self.inicio + self.dur / 2 - t0) * fps_a))
        passo = max(1, aw // 135)
        ref = vids[k_ref][::passo, ::passo].astype(np.float32)
        aceitos = []
        for k in range(n):
            if not cob[k]:
                continue                      # sem recorte neste instante: a pessoa sujaria o fundo
            mlo = Image.fromarray(mats[k]).filter(ImageFilter.MaxFilter(21))
            fundo = np.asarray(mlo.resize((aw, ah), Image.BILINEAR)) < 6
            pequeno = vids[k][::passo, ::passo].astype(np.float32)
            fm = fundo[::passo, ::passo][: pequeno.shape[0], : pequeno.shape[1]]
            if fm.mean() > 0.05 and np.abs(pequeno - ref).mean(-1)[fm].mean() > 16:
                continue                      # outro plano: nao serve de fundo
            aceitos.append((k, fundo))
        if not aceitos:
            return self.placa_limpa(self.quadro(0), self.matte(0))

        def media(filtro=None):
            soma = np.zeros((ah, aw, 3), np.float32)
            peso = np.zeros((ah, aw), np.float32)
            for k, fundo in aceitos:
                f = vids[k].astype(np.float32)
                wgt = fundo if filtro is None else (fundo & (np.abs(f - filtro).max(-1) < 28))
                wgt = wgt.astype(np.float32)
                soma += f * wgt[..., None]
                peso += wgt
            return soma / np.maximum(peso, 1)[..., None], peso

        m1, _ = media()
        placa, peso = media(m1)
        minimo = max(2, min(8, len(aceitos) // 8))
        conhecido = peso >= minimo
        # a beirada do buraco ainda carrega contorno escuro da pessoa (cabelo,
        # borrao de movimento): ela entra no buraco em vez de servir de fonte
        er = impar(31 * aw / W)
        conhecido = ~np.asarray(Image.fromarray(((~conhecido) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(er))).astype(bool)
        visto = conhecido.copy()
        if (~conhecido).any():
            placa, conhecido = self._repetir_fachada(placa, conhecido)
        if (~conhecido).any():
            cheio = self.placa_limpa(placa.clip(0, 255).astype(np.uint8), ((~conhecido) * 255).astype(np.uint8), ja_dilatado=True)
            placa = np.where(conhecido[..., None], placa, cheio.astype(np.float32))
        placa = placa.clip(0, 255).astype(np.uint8)
        if (~visto).any():
            # costura macia so no que foi inventado, e DEPOIS de tudo preenchido
            # (antes, o filtro puxava o preto do buraco vazio e riscava a borda).
            # A mediana apaga o fio escuro das emendas; o desfoque assenta.
            # A costura e em rampa, nao em degrau: com a troca seca, a silhueta
            # do buraco aparecia serrilhada em volta da pessoa na vertigem.
            suave = np.asarray(Image.fromarray(placa).filter(ImageFilter.MedianFilter(7))
                               .filter(ImageFilter.GaussianBlur(2.5 * aw / 540)), np.float32)
            r = max(2.0, 6.0 * aw / 540)
            alfa = np.asarray(Image.fromarray(((~visto) * 255).astype(np.uint8))
                              .filter(ImageFilter.GaussianBlur(r)), np.float32) / 255
            alfa = np.maximum(alfa * 1.6, (~visto).astype(np.float32)).clip(0, 1)[..., None]
            placa = (placa.astype(np.float32) * (1 - alfa) + suave * alfa).clip(0, 255).astype(np.uint8)
        if (aw, ah) != (self.w, self.h):
            placa = np.asarray(Image.fromarray(placa).resize((self.w, self.h), Image.BICUBIC))
        return placa
