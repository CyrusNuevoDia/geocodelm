#!/bin/sh
# build/wasm.sh   ->   /tmp/tools/map.wasm
set -e
cd "$(dirname "$0")/.."
clang++ --target=wasm32 -msimd128 -mbulk-memory -O3 -std=c++20 -ffp-contract=off -nostdlib -ffreestanding -fno-exceptions -fno-rtti -fno-threadsafe-statics -fvisibility=hidden -c src/map.cpp -o /tmp/tools/map.o
wasm-ld --no-entry --strip-all --gc-sections -z stack-size=65536 \
  --export=__wasm_call_ctors --export=reserve --export=room --export=open --export=table --export=count --export=locate /tmp/tools/map.o -o /tmp/tools/map.wasm
