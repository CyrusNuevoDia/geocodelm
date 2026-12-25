#!/bin/sh
# Rebuilds src/engine.wasm. Needs a clang with the wasm32 target and wasm-ld (Homebrew llvm, plus the copy in a Rust toolchain).
cd "$(dirname "$0")"
LLD=$(ls -d "$HOME"/.rustup/toolchains/*/lib/rustlib/aarch64-apple-darwin/bin/gcc-ld 2>/dev/null | head -1)
PATH="$PATH:$LLD" "${CLANG:-/opt/homebrew/opt/llvm/bin/clang}" --target=wasm32 -msimd128 -mbulk-memory -O3 -ffast-math -nostdlib \
  -Wl,--no-entry,--import-memory,--export=__heap_base,-z,stack-size=65536 -o src/engine.wasm src/engine.c
