#!/bin/sh
# Rebuilds src/nibbles.wasm, with the same tools as ../encoder/compile.sh.
cd "$(dirname "$0")"
LLD=$(ls -d "$HOME"/.rustup/toolchains/*/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld 2>/dev/null | head -1)
PATH="$PATH:$LLD" "${CLANG:-/opt/homebrew/opt/llvm/bin/clang}" --target=wasm32 -msimd128 -O3 -ffast-math -ffreestanding -fno-builtin -nostdlib \
  -Wl,--no-entry,--import-memory,-z,stack-size=65536 -o src/nibbles.wasm src/nibbles.c
