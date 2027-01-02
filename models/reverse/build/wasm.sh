#!/bin/sh
# build/wasm.sh   ->   /tmp/tools/map.wasm
set -e
cd "$(dirname "$0")/.."
source=src/map.cpp
output=/tmp/tools/map
extra=
if [ "${1:-}" = geometry ]; then
  source=build/geometry.cpp
  output=../../datasets/v8/build/geometry
  mkdir -p "$(dirname "$output")"
  extra=--export=geometry
fi
"${CXX:-clang++}" --target=wasm32 -msimd128 -mbulk-memory -O3 -std=c++20 -ffp-contract=off -nostdlib -ffreestanding -fno-exceptions -fno-rtti -fno-threadsafe-statics -fvisibility=hidden -c "$source" -o "$output.o"
"${WASM_LD:-wasm-ld}" --no-entry --strip-all --gc-sections -z stack-size=65536 \
  --export=__wasm_call_ctors --export=reserve --export=room --export=open --export=table --export=count --export=locate $extra "$output.o" -o "$output.wasm"
