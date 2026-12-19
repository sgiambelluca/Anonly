#!/usr/bin/env bash
set -euo pipefail

# Compila el bridge N-API en las dos arquitecturas que soporta macOS y las
# combina en un único Mach-O universal. Electron Builder puede construir el
# bundle universal, pero no transforma addons nativos que ya existen en el
# árbol de recursos: si se compila una sola vez, el bridge queda atado a la
# arquitectura del runner.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NATIVE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUTPUT="$NATIVE_DIR/build/Release/sparkle_bridge.node"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

ELECTRON_VERSION="44.2.0"
HEADERS_BASE="https://artifacts.electronjs.org/headers/dist/v$ELECTRON_VERSION"
HEADERS_FILE="node-v$ELECTRON_VERSION-headers.tar.gz"

# Los headers de Electron se bajan y se descomprimen acá, y node-gyp los recibe
# con --nodedir. Si los bajara él, los descomprimiría con el `tar` del árbol,
# que el override de seguridad sube a 8, y node-gyp 13 usa una API que `tar` 8
# ya no tiene («extract needs input or file»). El SHA-256 se verifica contra el
# SHASUMS256.txt de Electron, como hace node-gyp.
curl -fsSL --retry 3 -o "$TMP_DIR/$HEADERS_FILE" "$HEADERS_BASE/$HEADERS_FILE"
curl -fsSL --retry 3 -o "$TMP_DIR/SHASUMS256.txt" "$HEADERS_BASE/SHASUMS256.txt"
EXPECTED="$(awk -v file="$HEADERS_FILE" '$2 == file { print $1 }' "$TMP_DIR/SHASUMS256.txt")"
ACTUAL="$(shasum -a 256 "$TMP_DIR/$HEADERS_FILE" | awk '{ print $1 }')"
if [ -z "$EXPECTED" ] || [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "los headers de Electron $ELECTRON_VERSION no coinciden con SHASUMS256.txt" >&2
  exit 1
fi
tar -xzf "$TMP_DIR/$HEADERS_FILE" -C "$TMP_DIR"
NODE_DIR="$TMP_DIR/node_headers"

build_arch() {
  local arch="$1"
  node-gyp rebuild \
    --directory="$NATIVE_DIR" \
    --target="$ELECTRON_VERSION" \
    --nodedir="$NODE_DIR" \
    --arch="$arch"
  cp "$OUTPUT" "$TMP_DIR/sparkle_bridge-$arch.node"
}

build_arch arm64
build_arch x64

mkdir -p "$(dirname "$OUTPUT")"
lipo -create \
  "$TMP_DIR/sparkle_bridge-arm64.node" \
  "$TMP_DIR/sparkle_bridge-x64.node" \
  -output "$OUTPUT"

ARCHES="$(lipo -archs "$OUTPUT")"
has_arm64=false
has_x64=false
for arch in $ARCHES; do
  case "$arch" in
    arm64) has_arm64=true ;;
    x86_64) has_x64=true ;;
  esac
done
if [ "$has_arm64" != true ] || [ "$has_x64" != true ]; then
  echo "sparkle_bridge.node no es universal: $ARCHES" >&2
  exit 1
fi
echo "sparkle_bridge.node universal: $ARCHES"
