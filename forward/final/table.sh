#!/bin/bash
# In the cloud: table.sh <forward/table size> <store.bin> <out folder>   The package without a model, with a store of villages, into <out folder>/dist.
set -e
cd "$(dirname "$0")/../.."
rm -rf "$3/dist"; mkdir -p "$3/dist"
cp -L "forward/table/$1"/dist/{names.txt,places.bin,aliases.txt,sounds.txt,kernel.wasm} "$3/dist/"
cp -L "$2" "$3/dist/villages.bin"
bun build forward/final/table/index.ts --target=browser --external=node:fs/promises --minify --outfile="$3/dist/index.js" > /dev/null
