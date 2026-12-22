#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
#  Instalar (ou atualizar) o Klipe no Mac.  Clique duas vezes neste arquivo.
#
#  O que ele faz, nesta ordem:
#   1. instala o Homebrew (se faltar), o Node 22, o Python 3.11 e o FFmpeg
#   2. baixa o Klipe do GitHub para a pasta Klipe da sua pasta pessoal (~/Klipe)
#      (numa reinstalacao, atualiza so o codigo: projetos e ajustes ficam)
#   3. instala o que o editor e o motor de video usam
#   4. instala o MediaPipe: recorte da pessoa, maos, gestos, corpo, rosto,
#      objetos e sons (Remover fundo, efeitos e o que segue a mao)
#   5. poe o icone "Klipe" na Mesa e abre o Klipe no navegador
#
#  Senha: so o Homebrew pede a SUA senha do Mac, e so na primeira vez. Ela e
#  digitada por voce, aqui na janela; nada e guardado.
#
#  Para o Claude Code instalar (nada espera o teclado): KLIPE_SEM_PERGUNTAS=1.
#  Ver INSTALAR_COM_CLAUDE.md. Outras: KLIPE_HOME (pasta), KLIPE_RAMO (branch),
#  KLIPE_REPO, KLIPE_SEM_RECORTE=1, KLIPE_NAO_ABRIR=1.
# ─────────────────────────────────────────────────────────────────────────────
set -u

KLIPE="${KLIPE_HOME:-$HOME/Klipe}"
REPO="${KLIPE_REPO:-https://github.com/neuroinovatech-lab/Klipe.git}"
RAMO="${KLIPE_RAMO:-main}"
SEM_PERGUNTAS="${KLIPE_SEM_PERGUNTAS:-0}"
LOGS="$HOME/Library/Logs/Klipe"
mkdir -p "$LOGS"

passo() { printf "\n\033[1m%s\033[0m\n" "$1"; }
ok()    { printf "   ok: %s\n" "$1"; }
falha() {
  printf "\n\033[31mNao deu certo: %s\033[0m\n" "$1"
  if [ "$SEM_PERGUNTAS" = "1" ]; then
    printf "KLIPE_FALHA: %s\n" "$1"
    exit "${2:-1}"
  fi
  printf "Tire uma foto desta janela e mande para quem passou o Klipe.\n"
  read -r -p "Aperte Enter para fechar." _
  exit 1
}

[ "${TERM:-dumb}" != "dumb" ] && clear
[ "$(uname -s)" = "Darwin" ] || falha "NAO_E_MAC: este instalador e so para Mac."
echo "Instalando o Klipe. Leva de 10 a 30 minutos na primeira vez."
echo "Pode deixar a janela aberta e ir fazendo outra coisa."

# ── 1. Homebrew, Node 22, Python 3.11, FFmpeg ───────────────────────────────
passo "1/5  Programas de base"
if [ "${KLIPE_USAR_PATH:-0}" = "1" ]; then
  # Em máquinas já preparadas, inclusive Intel sem binários do Homebrew.
  for programa in node npm python3.11 ffmpeg ffprobe git; do
    command -v "$programa" >/dev/null || falha "falta $programa no PATH."
  done
  NODE_BIN="$(dirname "$(command -v node)")"
  "$NODE_BIN/node" -e 'process.exit(Number(process.versions.node.split(".")[0]) === 22 ? 0 : 1)' \
    || falha "KLIPE_USAR_PATH requer Node 22."
  PY311="$(command -v python3.11)"
  FFMPEG="$(command -v ffmpeg)"
  FFPROBE="$(command -v ffprobe)"
  MEDIA_BIN="$(dirname "$FFMPEG")"
else
if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"
elif [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi
if ! command -v brew >/dev/null 2>&1 && [ "$SEM_PERGUNTAS" = "1" ]; then
  # o Homebrew pede a senha do Mac: so a propria pessoa pode digitar
  falha "PRECISA_HOMEBREW: falta o Homebrew, e ele pede a senha do Mac. A pessoa roda no Terminal: /bin/bash -c \"\$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)\"" 2
fi
if ! command -v brew >/dev/null 2>&1; then
  echo "   Vou instalar o Homebrew. Ele vai pedir a SUA senha do Mac (a de ligar o computador)."
  echo "   Ao digitar, nada aparece na tela: e normal. Depois aperte Enter."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" \
    || falha "o Homebrew nao instalou."
  if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"
  else eval "$(/usr/local/bin/brew shellenv)"; fi
fi
ok "Homebrew"
brew install node@22 python@3.11 ffmpeg > "$LOGS/instalar-brew.log" 2>&1 \
  || falha "nao consegui instalar o Node, o Python ou o FFmpeg. Veja $LOGS/instalar-brew.log"
command -v git >/dev/null 2>&1 || brew install git >> "$LOGS/instalar-brew.log" 2>&1 \
  || falha "nao consegui instalar o git."
NODE_BIN="$(brew --prefix node@22)/bin"
PY311="$(brew --prefix python@3.11)/bin/python3.11"
# O prefixo da fórmula também funciona quando o Homebrew não criou links globais.
MEDIA_BIN="$(brew --prefix ffmpeg)/bin"
FFMPEG="$MEDIA_BIN/ffmpeg"
FFPROBE="$MEDIA_BIN/ffprobe"
if [ ! -x "$FFMPEG" ] || [ ! -x "$FFPROBE" ]; then
  MEDIA_BIN="$(brew --prefix)/bin"
  FFMPEG="$MEDIA_BIN/ffmpeg"
  FFPROBE="$MEDIA_BIN/ffprobe"
fi
fi
for x in "$NODE_BIN/node" "$NODE_BIN/npm" "$PY311" "$FFMPEG" "$FFPROBE"; do
  [ -x "$x" ] || falha "depois de instalar, nao achei $x."
done
export PATH="$NODE_BIN:$MEDIA_BIN:$PATH"
ok "Node $("$NODE_BIN/node" -v), Python 3.11 e FFmpeg"

# ── 2. Codigo em ~/Klipe, pelo git (o botao Atualizar do Klipe usa o git) ────
passo "2/5  Klipe em $KLIPE"
if [ -d "$KLIPE/.git" ]; then
  cd "$KLIPE" || falha "nao consegui abrir $KLIPE."
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    falha "ALTERACOES_LOCAIS: o codigo em $KLIPE foi modificado (veja: git -C $KLIPE status). Nada foi mexido. Os projetos ficam em public/projects e nao contam."
  fi
  git fetch --quiet origin "$RAMO" || falha "nao consegui falar com o GitHub."
  git checkout --quiet "$RAMO" 2>/dev/null || git checkout --quiet -b "$RAMO" "origin/$RAMO" \
    || falha "nao consegui trocar para a versao $RAMO."
  git merge --quiet --ff-only "origin/$RAMO" \
    || falha "DIVERGENTE: a copia em $KLIPE tem commits que o GitHub nao tem. Nada foi mexido."
  ok "codigo atualizado (projetos e ajustes continuam)"
elif [ -e "$KLIPE" ] && [ -n "$(ls -A "$KLIPE" 2>/dev/null)" ]; then
  falha "PASTA_OCUPADA: $KLIPE ja existe e nao e um Klipe baixado do GitHub. Nada foi mexido. Para instalar em outra pasta: KLIPE_HOME=/outra/pasta."
else
  mkdir -p "$(dirname "$KLIPE")"
  git clone --quiet --branch "$RAMO" "$REPO" "$KLIPE" > "$LOGS/instalar-git.log" 2>&1 \
    || falha "nao consegui baixar o Klipe do GitHub. Veja $LOGS/instalar-git.log"
  cd "$KLIPE" || falha "nao consegui abrir $KLIPE."
  ok "baixado do GitHub ($(git rev-parse --short HEAD))"
fi

# ── 3. Dependencias do editor (Node) e do motor (Python) ────────────────────
passo "3/5  O que o editor e o motor usam (a primeira vez demora)"
"$NODE_BIN/npm" ci --no-audit --no-fund > "$LOGS/instalar-npm.log" 2>&1 \
  || falha "a instalacao das dependencias do editor falhou. Veja $LOGS/instalar-npm.log"
"$NODE_BIN/node" -e "const D=require('better-sqlite3'); new D(':memory:').close()" \
  || falha "o banco local do editor (better-sqlite3) nao abriu."
ok "editor"
if [ ! -x .venv/bin/python ] || ! .venv/bin/python -c 'import sys; sys.exit(sys.version_info[:2] != (3, 11))' 2>/dev/null; then
  rm -rf .venv
  "$PY311" -m venv .venv || falha "nao consegui criar o ambiente do Python."
fi
.venv/bin/python -m pip install -q --upgrade pip > "$LOGS/instalar-pip.log" 2>&1
.venv/bin/python -m pip install -r requirements.txt >> "$LOGS/instalar-pip.log" 2>&1 \
  || falha "a instalacao dos pacotes do Python falhou. Veja $LOGS/instalar-pip.log"
.venv/bin/python -c 'import skia, numpy, faster_whisper, requests, yt_dlp, PIL, glfw; from google import genai' \
  || falha "os pacotes do Python instalaram, mas nao abrem."
ok "motor de video"

# ── 4. MediaPipe: recorte da pessoa, maos, corpo, rosto, objetos e sons ─────
passo "4/5  Recorte e rastreio (MediaPipe)"
if [ "${KLIPE_SEM_RECORTE:-0}" = "1" ]; then
  echo "   pulado (KLIPE_SEM_RECORTE=1)"
elif [ "$(uname -m)" != "arm64" ]; then
  # o MediaPipe nao publica versao para Mac com processador Intel
  echo "   Este Mac e Intel: o MediaPipe so existe para Mac com chip Apple (M1 em diante)."
  echo "   O editor e o render funcionam; o recorte da pessoa e o rastreio de maos, rosto e objetos, nao."
  echo "KLIPE_AVISO: RECORTE_INDISPONIVEL_INTEL"
else
  .venv/bin/python tools/setup_assistant_vision.py > "$LOGS/instalar-recorte.log" 2>&1 \
    || falha "a instalacao do MediaPipe falhou. Veja $LOGS/instalar-recorte.log"
  .venv-vision/bin/python -c 'import mediapipe, cv2' \
    || falha "o MediaPipe instalou, mas nao abre."
  if .venv/bin/python tools/mediapipe_modelos.py --listar | grep -q FALTA; then
    falha "faltam modelos do MediaPipe. Veja $LOGS/instalar-recorte.log"
  fi
  ok "MediaPipe: recorte, maos, gestos, corpo, rosto, objetos e sons"
fi

# ── 5. Configuracao local, icone e abrir ────────────────────────────────────
passo "5/5  Icone na Mesa e abrir"
.venv/bin/python -c 'import json, sys; json.dump(dict(zip(["node", "python", "ffmpeg", "ffprobe"], sys.argv[1:5])), open(".klipe-runtime.json", "w"), indent=2)' \
  "$NODE_BIN/node" "$KLIPE/.venv/bin/python" "$FFMPEG" "$FFPROBE" || falha "nao consegui gravar .klipe-runtime.json."
.venv/bin/python tools/verificar_ffmpeg.py >> "$LOGS/instalar-brew.log" 2>&1 \
  || falha "FFmpeg ou FFprobe falhou no teste de vídeo. Consulte $LOGS/instalar-brew.log."
rm -rf "$HOME/Desktop/Klipe.app"
osacompile -o "$HOME/Desktop/Klipe.app" \
  -e "do shell script \"/bin/bash '$KLIPE/mac/abrir_klipe.sh'\"" >/dev/null 2>&1 \
  && ok "clique em Klipe na Mesa para abrir" \
  || echo "   Nao criei o icone. Para abrir: bash \"$KLIPE/mac/abrir_klipe.sh\""

SAIDA="$(/bin/bash "$KLIPE/mac/abrir_klipe.sh" 2>&1 | tail -1)"
case "$SAIDA" in
  KLIPE_ABERTO*) URL="${SAIDA#KLIPE_ABERTO }" ;;
  *) falha "o Klipe instalou, mas nao abriu: ${SAIDA#KLIPE_FALHA: }" ;;
esac
echo
echo "Pronto! O Klipe esta aberto em $URL"
echo "Para abrir de novo: o icone Klipe na Mesa."
if [ "$SEM_PERGUNTAS" = "1" ]; then
  echo "KLIPE_INSTALADO_OK em $KLIPE ($URL)"
  exit 0
fi
read -r -p "Aperte Enter para fechar." _
