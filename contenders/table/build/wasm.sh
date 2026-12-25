#!/bin/sh
# Compiles src/search.c to src/search.wasm. Needs LLVM's clang and wasm-ld (rustup ships one).
set -e
cd "$(dirname "$0")/.."
clang=${CLANG:-/opt/homebrew/opt/llvm/bin/clang}
ld=${WASM_LD:-$(ls "$HOME"/.rustup/toolchains/*aarch64*/lib/rustlib/*/bin/gcc-ld/wasm-ld | head -1)}
$clang --target=wasm32 -msimd128 -O3 -ffreestanding -fno-builtin -nostdlib -c src/search.c -o search.o
exports=
for name in one two insert rest begin places totals found keep limit trace __heap_base; do exports="$exports --export=$name"; done
$ld --no-entry --strip-all --initial-memory=2097152 $exports search.o -o src/search.wasm
rm search.o
ls -l src/search.wasm
