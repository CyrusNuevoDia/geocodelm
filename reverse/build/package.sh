#!/bin/sh
# build/package.sh <size, such as 1mb> <folder with what work/planner wrote>
set -e
cd "$(dirname "$0")/.."
mkdir -p "$1/dist"
rm -f "$1"/dist/*
cp "$2"/*.bin /tmp/tools/map.wasm "$1/dist/"
if [ -f "$2/names.bin" ]; then /tmp/tools/quicken "$2/map.bin" "$1/dist/map.bin"; fi  # the sizes with bytes to spare open faster this way
right() { awk -v set="$1" -v column="$2" '$1 == set { printf "%.2f", $column / 100 }' "$log"; }
log="$2/log"
bun build src/index.ts --target=browser --external node:fs --minify --outfile="$1/dist/index.js" \
  --define NAMES="$([ -f "$2/names.bin" ] && echo true || echo false)" \
  --define CITY_RIGHT="$(right people 7)" --define REGION_RIGHT="$(right land 5)" > /dev/null
