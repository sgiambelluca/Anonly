#!/bin/bash
# Compila LibreOffice 26.8.3.1 a WebAssembly, sin interfaz gráfica y sin código dinámico (ADR-240 §1).
#
# Se corre a mano en WSL o Linux (Ubuntu 24.04). Compilar tarda entre 75 y 85 minutos con 12 hilos y
# ocupa unos 9,5 GB: ver README.md. Uso:
#
#   tools/lowa/build.sh deps        # dependencias del sistema (como root)
#   tools/lowa/build.sh clone       # el código de LibreOffice, en el tag fijado
#   tools/lowa/build.sh emsdk       # Emscripten 4.0.10
#   tools/lowa/build.sh configure   # autogen.sh con autogen.input y el parche del enlace
#   tools/lowa/build.sh build       # make build (la compilación larga)
#   tools/lowa/build.sh relink      # solo reenlaza, con otros flags (~11 min): EXTRA_LO_WASM_LDFLAGS="..." tools/lowa/build.sh relink
#   tools/lowa/build.sh export <dir># copia soffice.{js,wasm,data,data.js.metadata} a <dir>
#
# LOWA_HOME (por defecto $HOME/lowa) es donde se clona y se compila. JOBS (por defecto 10) son los hilos de make.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOWA_HOME="${LOWA_HOME:-$HOME/lowa}"
JOBS="${JOBS:-10}"
LO_TAG="libreoffice-26.8.3.1"
LO_COMMIT="861effc5289d539f15c4c18d1ba8579ffd78728b"
EMSDK_VERSION="4.0.10"
# Sin esto el enlace no corre con la CSP de la app: elimina el `new Function` de Embind (ADR-240 §1).
DEFAULT_LDFLAGS="-sDYNAMIC_EXECUTION=0"

# configure aborta con "strawberry-perl-portable is a requirement" si el PATH de WSL trae /mnt/c/...
clean_path() {
  PATH="$(echo "$PATH" | tr ':' '\n' | grep -v '^/mnt/' | paste -sd:)"
  export PATH
}

emsdk_env() {
  # shellcheck disable=SC1091
  source "$LOWA_HOME/emsdk/emsdk_env.sh" >/dev/null 2>&1
}

cmd_deps() {
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  # La lista que usó el spike. No se probó cuál es el mínimo.
  apt-get install -y -qq build-essential git zip unzip ccache flex bison gperf perl python3 python3-venv \
    pkg-config libxml2-utils xsltproc nasm autoconf automake libtool curl xz-utils ca-certificates cmake \
    ninja-build libfontconfig-dev libcups2-dev libssl-dev libkrb5-dev gettext openjdk-17-jdk-headless ant
}

cmd_clone() {
  mkdir -p "$LOWA_HOME"
  cd "$LOWA_HOME"
  rm -rf core
  # En primer plano y sin opciones de HTTP: en segundo plano falló con "the remote end hung up unexpectedly".
  git clone --depth 1 --branch "$LO_TAG" https://github.com/LibreOffice/core.git core
  local actual
  actual="$(git -C core rev-parse HEAD)"
  if [ "$actual" != "$LO_COMMIT" ]; then
    echo "El commit clonado ($actual) no es el fijado ($LO_COMMIT)." >&2
    exit 1
  fi
}

cmd_emsdk() {
  mkdir -p "$LOWA_HOME"
  cd "$LOWA_HOME"
  [ -d emsdk ] || git clone --depth 1 https://github.com/emscripten-core/emsdk.git
  cd emsdk
  ./emsdk install "$EMSDK_VERSION"
  ./emsdk activate "$EMSDK_VERSION"
}

cmd_configure() {
  clean_path
  emsdk_env
  cd "$LOWA_HOME/core"
  # El gancho de una línea que deja pasar flags de enlace extra (ADR-240 §1).
  if ! grep -q EXTRA_LO_WASM_LDFLAGS solenv/gbuild/platform/EMSCRIPTEN_INTEL_GCC.mk; then
    git apply "$HERE/lo-core.patch"
  fi
  cp "$HERE/autogen.input" autogen.input
  ./autogen.sh
}

cmd_build() {
  clean_path
  emsdk_env
  cd "$LOWA_HOME/core"
  export EXTRA_LO_WASM_LDFLAGS="${EXTRA_LO_WASM_LDFLAGS:-$DEFAULT_LDFLAGS}"
  # `make build` no corre los tests; `build-nocheck` no existe.
  make -j"$JOBS" build
}

cmd_relink() {
  clean_path
  emsdk_env
  cd "$LOWA_HOME/core"
  export EXTRA_LO_WASM_LDFLAGS="${EXTRA_LO_WASM_LDFLAGS:-$DEFAULT_LDFLAGS}"
  rm -f instdir/program/soffice.js instdir/program/soffice.wasm \
    workdir/LinkTarget/Executable/soffice.js \
    workdir/installation/LibreOffice/emscripten/soffice.js \
    workdir/installation/LibreOffice/emscripten/soffice.wasm
  make Executable_soffice_bin
  make build
}

cmd_export() {
  local out="${1:?uso: build.sh export <directorio>}"
  mkdir -p "$out"
  cd "$LOWA_HOME/core/instdir/program"
  cp soffice.js soffice.wasm soffice.data soffice.data.js.metadata "$out/"
  ls -l "$out"
}

case "${1:-}" in
  deps) cmd_deps ;;
  clone) cmd_clone ;;
  emsdk) cmd_emsdk ;;
  configure) cmd_configure ;;
  build) cmd_build ;;
  relink) cmd_relink ;;
  export) shift; cmd_export "$@" ;;
  *) sed -n '2,17p' "${BASH_SOURCE[0]}"; exit 2 ;;
esac
