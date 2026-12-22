#!/bin/bash
# Abre o Klipe no Mac: liga o servidor (se ainda nao estiver ligado) e abre o
# navegador. E o que o icone "Klipe" da Mesa roda.
#
#   KLIPE_NAO_ABRIR=1  so liga, nao abre o navegador (instalador, testes)
#   KLIPE_PORT=3005    prefere esta porta
#
# Ultima linha: "KLIPE_ABERTO http://127.0.0.1:<porta>" ou "KLIPE_FALHA: ...".
set -u

KLIPE="$(cd "$(dirname "$0")/.." && pwd)"
LOGS="$HOME/Library/Logs/Klipe"
mkdir -p "$LOGS"
cd "$KLIPE" || exit 1

if [ ! -d node_modules ] || [ ! -x .venv/bin/python ]; then
  echo "KLIPE_FALHA: o Klipe ainda nao foi instalado em $KLIPE. Rode mac/Instalar Klipe.command."
  exit 1
fi

# Programas que o instalador escolheu (.klipe-runtime.json). Sem o arquivo
# (instalacao feita a mao), vale o que estiver no PATH.
export PATH="/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
RT="$KLIPE/.klipe-runtime.json"
ler() { [ -f "$RT" ] && .venv/bin/python -c "import json,sys; print(json.load(open(sys.argv[1], encoding='utf-8-sig')).get(sys.argv[2]) or '')" "$RT" "$1"; }
NODE="$(ler node)"; [[ -f "$NODE" && -x "$NODE" && "$NODE" != *.exe ]] || NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "KLIPE_FALHA: Node nao encontrado. Rode mac/Instalar Klipe.command."; exit 1; }
FF="$(.venv/bin/python -c 'from motioncore.ffbin import ffmpeg; print(ffmpeg())')"
FP="$(.venv/bin/python -c 'from motioncore.ffbin import ffprobe; print(ffprobe())')"
if [[ ! -x "$FF" || ! -x "$FP" ]]; then
  echo "KLIPE_FALHA: FFmpeg ou FFprobe indisponível. Rode mac/Instalar Klipe.command."
  exit 1
fi
export KLIPE_FFMPEG="$FF" KLIPE_FFPROBE="$FP"
export PATH="$(dirname "$NODE"):$(dirname "$FF"):$(dirname "$FP"):$PATH"
export PYTHON_EXE="$KLIPE/.venv/bin/python"

e_klipe() {
  curl -s --max-time 3 "http://127.0.0.1:$1/" 2>/dev/null | grep -q "Klipe" || return 1
  # Evita abrir a interface nova com uma versão anterior do servidor em memória.
  curl -fsS --max-time 3 "http://127.0.0.1:$1/api/klipe/runtime" 2>/dev/null | grep -q '"mediaResolver":2' || return 1
  if [ -f "$KLIPE/base-camera.js" ]; then
    curl -s --max-time 2 "http://127.0.0.1:$1/api/base-camera" 2>/dev/null | grep -q '"version":1' || return 1
  fi
  if [ -f "$KLIPE/estudio-api.js" ]; then
    curl -s --max-time 2 "http://127.0.0.1:$1/api/estudio" 2>/dev/null | grep -q '"status":"error"' || return 1
  fi
  return 0
}
ocupada() { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" 2>/dev/null || nc -z 127.0.0.1 "$1" >/dev/null 2>&1; }

PREF="${KLIPE_PORT:-3002}"
# 3011 fica livre: e a porta padrao do MotionCore, o desenhista do preview
PORTAS="$PREF 3002 3003 3004 3005 3006 3007 3008 3009 3010"
URL=""
for p in $PORTAS; do                     # ja esta aberto?
  if e_klipe "$p"; then URL="http://127.0.0.1:$p"; break; fi
done
if [ -z "$URL" ]; then
  for p in $PORTAS; do                   # primeira porta livre
    ocupada "$p" || { PORTA="$p"; break; }
  done
  [ -n "${PORTA:-}" ] || { echo "KLIPE_FALHA: nenhuma porta livre entre 3002 e 3010."; exit 1; }
  echo "--- $(date '+%Y-%m-%d %H:%M:%S') ligando na porta $PORTA" >> "$LOGS/servidor.log"
  PORT="$PORTA" nohup "$NODE" editor-server.js >> "$LOGS/servidor.log" 2>&1 < /dev/null &
  for _ in $(seq 1 60); do
    if e_klipe "$PORTA"; then URL="http://127.0.0.1:$PORTA"; break; fi
    sleep 0.5
  done
  [ -n "$URL" ] || { echo "KLIPE_FALHA: o Klipe nao respondeu na porta $PORTA. Veja $LOGS/servidor.log"; exit 1; }
fi

[ "${KLIPE_NAO_ABRIR:-0}" = "1" ] || open "$URL"
echo "KLIPE_ABERTO $URL"
