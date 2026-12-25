#!/bin/bash
# Builds the native library for training and encoding, and the reader for shipping.
set -e
cd "$(dirname "$0")"
mkdir -p work
clang -O3 -march=native -ffp-contract=off -shared -fPIC -Wall -Wno-unused-function -o work/new.dylib src/codec.c
mv work/new.dylib work/codec.dylib
clang --target=wasm32 -msimd128 -mbulk-memory -O3 -ffp-contract=off -nostdlib -ffreestanding -Wall -Wno-unused-function -c src/codec.c -o work/codec.o
wasm-ld --no-entry --strip-all --export=alloc --export=numbers_read --export=reader_new --export=names_read --export=locate --export=net_load --export=net_size \
  --initial-memory=4194304 -z stack-size=262144 work/codec.o -o work/codec.wasm
ls -l work/codec.wasm
