#!/bin/sh
# bundle.sh <folder>...   Writes index.js for whatever files are in <folder>/dist.
set -e
here=$(cd "$(dirname "$0")" && pwd)
node "$here/adapt.ts"
for folder in "$@"; do
  files=$(cd "$folder/dist" && ls | grep -v index.js | sed 's/.*/"&"/' | paste -sd, -)
  bun build "$here/src/index.ts" --target=browser --external=node:fs/promises --minify "--define=FILES=[$files]" "--define=VILLAGES=$([ -f "$folder/dist/villages.bin" ] && echo true || echo false)" --outfile="$folder/dist/index.js" > /dev/null
done
