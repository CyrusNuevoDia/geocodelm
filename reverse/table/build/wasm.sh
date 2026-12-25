#!/bin/sh
# build/wasm.sh   ->   work/map.wasm
set -e
mkdir -p "$(dirname "$0")/../work"
cd "$(dirname "$0")/.."
clang++ --target=wasm32 -msimd128 -mbulk-memory -O3 -std=c++20 -ffp-contract=off -nostdlib -ffreestanding -fno-exceptions -fno-rtti -fno-threadsafe-statics -fvisibility=hidden -c src/map.cpp -o work/map.o
wasm-ld --no-entry --strip-all --gc-sections -z stack-size=65536 \
  --export=__wasm_call_ctors --export=reserve --export=room --export=open --export=table --export=count --export=locate work/map.o -o work/map.wasm
