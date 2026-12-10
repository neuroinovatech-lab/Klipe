# -*- coding: utf-8 -*-
"""TRACK DE CORTE — fluxo em 2 etapas (ideia do user, estilo paginas do DaVinci).

  python cortes_track.py detectar [config]   -> PROPOE cortes em cfg["cutMarks"] (nao corta nada)
  python cortes_track.py aplicar  [config]   -> aplica os cutMarks, remapeia tudo, refaz legendas

`config` e o edit_config.json do projeto. O servidor passa o da aba que pediu;
sem ele vale o global antigo (public/edit_config.json). Antes nao havia o
argumento, e a pagina Cut de um projeto em /p/<slug> lia e gravava o global —
que e de outro projeto, ou de nenhum.

Por que existe: cortar e remapear de uma vez so nao deixa margem pra revisao, e
os erros sao sempre de fracao de segundo (a cauda da palavra). Propondo primeiro,
o user ve as marcas vermelhas na timeline, arrasta a borda de cada uma, apaga o
que nao quer — e so entao manda aplicar.
"""
import json, math, os, re, subprocess, sys, wave, bisect, shutil, time
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
from motioncore.ffbin import ffmpeg as _ffmpeg, ffprobe as _ffprobe  # noqa: E402

FF = _ffmpeg()
FFPROBE = _ffprobe()
FPS = 30
CFG = os.path.join(ROOT, "public", "edit_config.json")


def proj_dir(cfg):
    src = cfg.get("videoSrc", "")
    d = os.path.join(ROOT, "public", os.path.dirname(src))
    return d if os.path.isdir(d) else os.path.join(ROOT, "public")


def original_de(video):
    """Onde fica o original de um video cortado (`x.mp4` -> `x_PRE_CORTES.mp4`).

    Pelo nome sem a extensao: o import local aceita .mov/.mkv, e o
    `replace(".mp4", ...)` de antes devolvia o PROPRIO arquivo — o backup
    sobrescrevia o original na primeira aplicacao.
    """
    base, ext = os.path.splitext(video)
    return f"{base}_PRE_CORTES{ext or '.mp4'}"


def duracao(arq):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                        "-of", "csv=p=0", arq], capture_output=True, text=True)
    return round(float(r.stdout.strip()), 3)


def gravar_cfg(cfg, cfg_path):
    """Grava no config pedido e, se o projeto for outro arquivo, nele tambem.

    No caminho antigo (config global) isso mantem o espelho no projeto; no
    novo os dois caminhos sao o mesmo arquivo e ele e gravado uma vez so.
    """
    alvos = {os.path.normcase(os.path.abspath(cfg_path)): cfg_path}
    proj = os.path.join(proj_dir(cfg), "edit_config.json")
    if os.path.isdir(os.path.dirname(proj)):
        alvos.setdefault(os.path.normcase(os.path.abspath(proj)), proj)
    for p in alvos.values():
        with open(p, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)


def carregar_audio(video, wav):
    subprocess.run([FF, "-y", "-v", "error", "-i", video, "-vn", "-ac", "1",
                    "-ar", "16000", "-c:a", "pcm_s16le", wav], check=True)
    wf = wave.open(wav, "rb")
    sr = wf.getframerate()
    a = np.abs(np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.int32))
    wf.close()
    return a, sr


def whisper(modelo="large-v3"):
    """O modelo na placa se der; senao na CPU.

    No ambiente `klipe` o CTranslate2 enxerga a placa mas falta o cuBLAS, e o
    erro so aparece na primeira transcricao — por isso o teste e transcrever um
    trecho mudo, nao so carregar o modelo.
    """
    from faster_whisper import WhisperModel
    try:
        m = WhisperModel(modelo, device="cuda", compute_type="float16")
        list(m.transcribe(np.zeros(16000, dtype=np.float32), language="pt")[0])
        return m, "cuda"
    except Exception:
        return WhisperModel(modelo, device="cpu", compute_type="int8"), "cpu"


# mesmas margens validadas em 2026-07-31 (ver feedback_cut_validation_audio)
GAP_MIN, PAD_POS, PAD_ANTES, DB_CAUDA, DB_ONSET = 0.75, 0.32, 0.20, -28, -24


def pausas(words, a, SR, D0, gap_min=GAP_MIN):
    """Marcas de corte nas pausas entre `words` ([(ini, fim)], tempo do original).

    Corta so o miolo da pausa: PAD_POS depois da palavra (o Whisper encerra a
    palavra antes da cauda do som) e PAD_ANTES antes da proxima. A borda anda
    ate o audio estar de fato baixo — e isso que impede comer o fim da palavra.
    """
    def pk(t0, d):
        i, j = max(0, int(t0 * SR)), min(len(a), int((t0 + d) * SR))
        return -90.0 if j <= i else 20 * math.log10(max(int(a[i:j].max()), 1) / 32768.0)

    marcas = []
    for i in range(len(words) - 1):
        gap = words[i + 1][0] - words[i][1]
        if gap < gap_min:
            continue
        cs, ce = words[i][1] + PAD_POS, words[i + 1][0] - PAD_ANTES
        if ce - cs < 0.20 or cs < 0.5 or ce > D0 - 1.0:
            continue
        ok = False
        for _ in range(5):
            if pk(cs - 0.16, 0.16) <= DB_CAUDA:
                ok = True
                break
            cs += 0.06
        if not ok or ce - cs < 0.20:
            continue
        if pk(ce, 0.14) > DB_ONSET:
            ce = words[i + 1][0] - 0.30
            if ce - cs < 0.20:
                continue
        # O corte nunca passa por cima de som alto, mesmo sem palavra no lugar:
        # o Whisper do video inteiro as vezes PULA palavras. No ensaio de
        # 2026-12-07 ele perdeu "A media" (6,6-7,4 s) e o vao entre "verdade" e
        # "nao" parecia de 2,1 s; o corte comia as duas palavras. Aqui a marca
        # so encolhe — nunca corta mais do que a regra acima.
        t = cs
        while t < ce:
            if pk(t, 0.02) > DB_ONSET:
                ce = t - PAD_ANTES
                break
            t += 0.02
        if ce - cs < 0.20:
            continue
        cs, ce = round(cs * FPS) / FPS, round(ce * FPS) / FPS
        if ce - cs < 0.20:
            continue
        if marcas and cs - marcas[-1]["endSec"] < 0.20:
            continue
        marcas.append({"id": f"cut{len(marcas):03d}", "startSec": round(cs, 3),
                       "endSec": round(ce, 3), "tipo": "pausa", "info": f"{gap:.2f}s"})
    return marcas


def detectar(cfg_path=CFG):
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    pd = proj_dir(cfg)
    video = os.path.join(ROOT, "public", cfg["videoSrc"])
    bkp = original_de(video)
    if os.path.exists(bkp):
        video = bkp          # marcas sempre no tempo do ORIGINAL
    wav = os.path.join(pd, "_cortes_audio.wav")
    a, SR = carregar_audio(video, wav)
    D0 = duracao(video)

    model, _ = whisper()
    segs, _ = model.transcribe(wav, language="pt", word_timestamps=True, vad_filter=True,
                               vad_parameters={"min_silence_duration_ms": 300}, beam_size=5)
    words = [(w.start, w.end) for s in segs for w in (s.words or [])]
    marcas = pausas(words, a, SR, D0)

    cfg["cutMarks"] = marcas
    gravar_cfg(cfg, cfg_path)
    total = sum(m["endSec"] - m["startSec"] for m in marcas)
    return {"ok": True, "cutMarks": marcas, "total": round(total, 2)}


def _mapa(cortes, dur_origem):
    """Devolve (para_cortado, para_origem, nova_duracao) pra uma lista de cortes."""
    cs = [c[0] for c in cortes]; ce = [c[1] for c in cortes]
    off, acc = [], 0.0
    for a, b in cortes:
        acc += b - a; off.append(acc)
    nd = round(dur_origem - acc, 3)

    def para_cortado(t):
        i = bisect.bisect_right(cs, t) - 1
        if i >= 0 and t < ce[i]:
            t = ce[i]
        i = bisect.bisect_right(ce, t) - 1
        return max(0.0, min(nd, t - (off[i] if i >= 0 else 0)))

    def para_origem(t):
        # inverso: soma de volta tudo que foi removido antes desse ponto
        acc2 = 0.0
        for (a, b) in cortes:
            if a - acc2 <= t + 1e-6:
                acc2 += b - a
            else:
                break
        return t + acc2

    return para_cortado, para_origem, nd


def regerar_splits(cfg, pd):
    """Remonta os split-screen (feather blend) nas posicoes NOVAS.

    O split nao e um b-roll comum: ele ja tem o video principal embutido. Depois
    de qualquer corte, o arquivo antigo mostra o trecho errado — a voz vem do
    video novo e a imagem do velho. Por isso todo apply tem que reconstruir.
    """
    video = os.path.join(pd, "video_cut.mp4")
    mask = os.path.join(pd, "assets", "feather_mask_1020.png")
    mapa_path = os.path.join(pd, "splits_map.json")
    if not (os.path.exists(video) and os.path.exists(mask)):
        return 0
    # mapa split -> broll de origem (persistido; sem ele nao da pra remontar)
    try:
        MAPA = json.load(open(mapa_path, encoding="utf-8"))
    except Exception:
        return 0

    ok = 0
    for b in cfg.get("brolls", []):
        nome = os.path.basename(b.get("src", ""))
        src = MAPA.get(nome)
        if not src:
            continue
        fonte = os.path.join(pd, "brolls", src)
        if not os.path.exists(fonte):
            continue
        t0 = float(b["startSec"]); dur = round(float(b["endSec"]) - t0, 3)
        r = subprocess.run([
            FF, "-y", "-v", "error", "-ss", f"{t0:.3f}", "-t", f"{dur:.3f}", "-i", video,
            "-stream_loop", "-1", "-i", fonte, "-i", mask, "-filter_complex",
            "[0:v]setpts=PTS-STARTPTS[t];"
            "[1:v]scale=1080:-1:force_original_aspect_ratio=increase,crop=1080:1020,setpts=PTS-STARTPTS[b];"
            "[2:v]format=gray[m];[b][m]alphamerge[ba];[t][ba]overlay=0:900[v]",
            "-map", "[v]", "-an", "-c:v", "h264_nvenc", "-preset", "p5", "-cq", "22",
            "-pix_fmt", "yuv420p", "-t", f"{dur:.3f}",
            os.path.join(pd, "splits", nome)], capture_output=True, text=True)
        if r.returncode == 0:
            ok += 1
    return ok


def tem_audio(arq):
    r = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "a", "-show_entries",
                        "stream=index", "-of", "csv=p=0", arq], capture_output=True, text=True)
    return bool(r.stdout.strip())


def codificar(entrada, script, saida, com_audio):
    """Grava o corte na placa (NVENC) se houver; senao no x264.

    Era so NVENC: em maquina sem NVIDIA o "Aplicar" falhava sempre, com um
    erro de encoder que ninguem associava ao corte.
    """
    mapa = ["-map", "[v]"] + (["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] if com_audio else [])
    for cod in (["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "19"],
                ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]):
        r = subprocess.run([FF, "-y", "-v", "error", "-i", entrada, "-/filter_complex", script,
                            *mapa, *cod, "-pix_fmt", "yuv420p", "-g", "30",
                            "-movflags", "+faststart", saida], capture_output=True, text=True)
        if r.returncode == 0:
            return None
    return r.stderr[-400:]


def legendas_da_transcricao(pd, keeps):
    """Legendas refeitas da transcricao (tempo do original) pelo mapa dos trechos mantidos.

    E a mesma conta do "Restaurar do Audio" do editor. Antes o corte zerava as
    legendas e so as refazia se o projeto tivesse um `_rebuild_captions.py`
    proprio — nos outros elas simplesmente sumiam.
    """
    arq = os.path.join(pd, "transcription.json")
    if not os.path.exists(arq):
        return []
    try:
        dados = json.load(open(arq, encoding="utf-8"))
    except (OSError, ValueError):
        return []
    segs = dados if isinstance(dados, list) else (dados.get("segments") or [])

    def o2n(t):
        acc = 0.0
        for a, b in keeps:
            if t < a - 0.001:
                return None
            if t <= b + 0.001:
                return round(acc + (t - a), 3)
            acc += b - a
        return None

    caps = []
    for seg in segs:
        ws = []
        for w in seg.get("words") or []:
            s, e = o2n(float(w["start"])), o2n(float(w["end"]))
            if s is not None and e is not None and e >= s:
                ws.append({"start": s, "end": e, "text": str(w.get("text", w.get("word", ""))).strip()})
        if seg.get("words"):
            # Pelas palavras que sobraram: um corte no comeco da frase (uma
            # tentativa refeita, tipicamente) nao pode levar o resto dela junto.
            # Sem palavra cortada, fica igual ao trecho original.
            if not ws or ws[-1]["end"] <= ws[0]["start"]:
                continue
            inteira = len(ws) == len(seg["words"])
            ns, ne = o2n(float(seg.get("start", 0))), o2n(float(seg.get("end", 0)))
            ns = ws[0]["start"] if ns is None or not inteira else ns
            ne = ws[-1]["end"] if ne is None or not inteira else ne
            texto = seg.get("text", "") if inteira else " ".join(w["text"] for w in ws)
        else:
            ns, ne = o2n(float(seg.get("start", 0))), o2n(float(seg.get("end", 0)))
            if ns is None or ne is None or ne <= ns:
                continue
            texto = seg.get("text", "")
        cap = {"id": f"cap-{len(caps) + 1:03d}", "startSec": ns, "endSec": ne, "text": texto}
        if ws:
            cap["words"] = ws
        caps.append(cap)
    return caps


def aplicar(cfg_path=CFG):
    """Reconstroi SEMPRE a partir do video ORIGINAL usando os cutMarks atuais.

    Isso e o que deixa o fluxo CUT <-> EDIT reversivel: mexer numa marca e
    aplicar de novo nao acumula perda, porque o corte nunca e feito em cima de
    um video ja cortado. Os elementos do config sao levados do tempo CORTADO
    atual -> tempo do ORIGINAL -> tempo do corte NOVO.
    """
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    pd = proj_dir(cfg)
    marcas = sorted(cfg.get("cutMarks", []), key=lambda m: m["startSec"])
    if not marcas:
        return {"error": "sem cutMarks"}

    video = os.path.join(ROOT, "public", cfg["videoSrc"])
    bkp = original_de(video)
    if not os.path.exists(bkp):
        shutil.copy(video, bkp)          # 1a vez: o atual VIRA o original

    # duracao real do ORIGINAL (fonte de verdade das marcas)
    D_ORIG = duracao(bkp)

    CORTES = [(round(float(m["startSec"]) * FPS) / FPS, round(float(m["endSec"]) * FPS) / FPS)
              for m in marcas]
    CORTES = [(a, b) for a, b in CORTES if b - a >= 0.10]
    novo_para_cortado, _, ND = _mapa(CORTES, D_ORIG)

    # marcas JA aplicadas no video atual (pra converter cortado -> original)
    aplicadas = [(float(m["startSec"]), float(m["endSec"]))
                 for m in sorted(cfg.get("appliedCutMarks", []), key=lambda m: m["startSec"])]
    _, atual_para_origem, _ = _mapa(aplicadas, D_ORIG) if aplicadas else (None, (lambda t: t), None)

    D0 = D_ORIG
    keeps, pos = [], 0.0
    for a, b in CORTES:
        if a > pos:
            keeps.append((pos, a))
        pos = b
    if pos < D0:
        keeps.append((pos, D0))

    if not keeps:
        return {"error": "os cortes cobrem o video inteiro"}

    com_audio = tem_audio(bkp)
    fc = []
    for i, (a, b) in enumerate(keeps):
        fc.append(f"[0:v]trim={a:.3f}:{b:.3f},setpts=PTS-STARTPTS[v{i}];")
        if com_audio:
            fc.append(f"[0:a]atrim={a:.3f}:{b:.3f},asetpts=PTS-STARTPTS[a{i}];")
    if com_audio:
        fc.append("".join(f"[v{i}][a{i}]" for i in range(len(keeps))) +
                  f"concat=n={len(keeps)}:v=1:a=1[v][a]")
    else:
        fc.append("".join(f"[v{i}]" for i in range(len(keeps))) +
                  f"concat=n={len(keeps)}:v=1:a=0[v]")
    script = os.path.join(pd, "_cortes_fc.txt")
    open(script, "w").write("".join(fc))
    tmp = os.path.join(pd, "_cortes_tmp.mp4")
    erro = codificar(bkp, script, tmp, com_audio)
    if erro:
        return {"error": erro}
    for _ in range(10):                      # Windows costuma segurar o handle
        try:
            os.remove(video); break
        except PermissionError:
            time.sleep(1.0)
    os.rename(tmp, video)

    # cortado-atual -> original -> cortado-novo
    def m(t):
        return novo_para_cortado(atual_para_origem(t))

    def dentro_de_corte(t_origem):
        """True se esse instante do ORIGINAL cai num trecho que sai."""
        for a, b in CORTES:
            if a - 1e-6 <= t_origem < b + 1e-6:
                return True
        return False

    def remap(arr, md):
        out = []
        for o in arr:
            # elemento inteiramente dentro de um trecho removido: descarta
            if dentro_de_corte(atual_para_origem(float(o["startSec"]))) and                dentro_de_corte(atual_para_origem(float(o["endSec"]))):
                continue
            s, e = m(float(o["startSec"])), m(float(o["endSec"]))
            if e - s < md or s >= ND - 0.05:
                continue
            o["startSec"], o["endSec"] = round(s, 3), round(e, 3)
            out.append(o)
        return out

    cfg["titles"] = remap(cfg.get("titles", []), 0.15)
    cfg["zooms"] = remap(cfg.get("zooms", []), 0.30)
    cfg["brolls"] = remap(cfg.get("brolls", []), 0.80)
    cfg["musicTracks"] = remap(cfg.get("musicTracks", []), 1.00)
    # SFX que cai DENTRO de um trecho removido tem que ser DESCARTADO, nao
    # empurrado pro ponto da emenda — senao varios colapsam no mesmo instante e
    # tocam empilhados (user 2026-07-31: "um monte de sfx sobreposta").
    sfx, empilhados = [], 0
    ocupado = []
    for o in sorted(cfg.get("sfx", []), key=lambda x: float(x["startSec"])):
        span = float(o["endSec"]) - float(o["startSec"])
        t_org = atual_para_origem(float(o["startSec"]))
        if dentro_de_corte(t_org):
            empilhados += 1
            continue
        s = novo_para_cortado(t_org)
        if s >= ND - 0.05:
            continue
        # rede de seguranca: 2 SFX no MESMO ponto = fica o de maior volume
        if ocupado and abs(ocupado[-1][0] - s) < 0.02:
            if (o.get("volume", 1) or 1) <= ocupado[-1][1]:
                empilhados += 1
                continue
            sfx.pop(); ocupado.pop()
        o["startSec"] = round(s, 3)
        o["endSec"] = round(min(s + span, ND), 3)   # SFX preserva a duracao do clip
        sfx.append(o)
        ocupado.append((s, o.get("volume", 1) or 1))
    cfg["sfx"] = sfx
    if empilhados:
        print(f"[cortes] {empilhados} SFX descartados (caiam em trecho cortado)", file=sys.stderr)
    cfg["videoDuration"] = ND
    for vc in cfg.get("videoClips", []):
        # startSec tambem precisa voltar pra 0: o clip do video passa a cobrir
        # o arquivo NOVO (que ja nasce so com o trecho mantido) do comeco ao
        # fim. Ficou faltando aqui — so aparecia quando o trecho mantido nao
        # comecava em 0 (ex.: importar so um pedaco do meio de um video longo),
        # porque no caso comum (tirar pausa dentro de um video que ja comeca
        # em 0) startSec ja era 0 e o bug nao tinha como aparecer.
        vc["startSec"] = 0; vc["endSec"] = ND; vc["baseDurationSec"] = ND
    # cutMarks PERMANECEM (sao a fonte de verdade da pagina CUT) e viram tambem
    # o registro do que esta baked no video atual — e isso que permite voltar
    # pro CUT, puxar uma borda e reaplicar sem perder fala.
    cfg["appliedCutMarks"] = [{"startSec": a, "endSec": b} for a, b in CORTES]
    # Mapa original -> cortado. E o que o "Restaurar do Audio" do editor usa
    # para trazer a transcricao (que fica no tempo do ORIGINAL) para o video
    # cortado. Sem ele, restaurar depois de cortar punha a legenda fora de
    # sincronia, tanto mais quanto mais para o fim do video.
    cfg["keepRanges"] = [[round(a, 3), round(b, 3)] for a, b in keeps]
    rc = os.path.join(pd, "_rebuild_captions.py")
    # legendas: um script proprio do projeto, se houver, refaz do audio final;
    # senao vem da transcricao pelo mapa (antes ficavam vazias)
    cfg["captions"] = [] if os.path.exists(rc) else legendas_da_transcricao(pd, keeps)
    gravar_cfg(cfg, cfg_path)

    # SPLITS: sao pre-montados com o video principal EMBUTIDO (feather blend).
    # Se nao regerar, cada split continua mostrando o momento ANTIGO do video
    # enquanto a voz vem do novo — imagem e audio deixam de bater no b-roll.
    n_split = regerar_splits(cfg, pd)

    if os.path.exists(rc):
        subprocess.run([sys.executable, rc], cwd=pd, capture_output=True, text=True)
    return {"ok": True, "duracao": ND, "cortes": len(CORTES), "splits": n_split,
            "legendas": len(cfg["captions"])}


if __name__ == "__main__":
    acao = sys.argv[1] if len(sys.argv) > 1 else "detectar"
    cfg_path = sys.argv[2] if len(sys.argv) > 2 else CFG
    print(json.dumps((detectar if acao == "detectar" else aplicar)(cfg_path), ensure_ascii=False))
