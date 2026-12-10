#!/bin/bash
# Abre o Klipe no Mac (o mesmo que o icone "Klipe" da Mesa).
# Para instalar ou atualizar: mac/Instalar Klipe.command (ver docs/INSTALACAO.md).
exec /bin/bash "$(cd "$(dirname "$0")" && pwd)/mac/abrir_klipe.sh"
