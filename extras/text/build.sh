#!/bin/sh
# build.sh   Bundles src/ into dist/index.js and prints what it weighs. Nothing else ships.
set -e
cd "$(dirname "$0")"
mkdir -p dist
bun build src/index.ts --target=browser --minify --outfile=dist/index.js > /dev/null
brotli -q 11 -f -k dist/index.js -o /tmp/index.js.br
echo "dist/index.js: $(wc -c < dist/index.js) bytes, $(wc -c < /tmp/index.js.br) after brotli"
