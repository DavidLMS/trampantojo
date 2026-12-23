#!/bin/sh
# Lanza las seis partes de la prueba a la vez. Uso: sh tests/todo.sh [carpeta de capturas]
cd "$(dirname "$0")/.." || exit 1
D=${1:-$(mktemp -d)}; mkdir -p "$D"; R=0; P=""
for t in flujo proyectos movil raros fotogramas offline; do node tests/e2e.mjs "$D" $t >"$D/$t.log" 2>&1 & P="$P $!"; done
for p in $P; do wait "$p" || R=1; done
for t in flujo proyectos movil raros fotogramas offline; do echo "== $t"; cat "$D/$t.log"; done
exit $R
