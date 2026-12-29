#!/bin/sh
set -eu
cd "$(dirname "$0")"
# The builders resolve repository inputs three levels up from this staging directory.
build=$(mktemp -d .build-XXXXXX)
trap 'rm -rf "$build"' EXIT
cp ./*.js ./*.json checksums.txt "$build/"
(
  cd "$build"
  mkdir dist
  node align.js
  node rewrite.js
  node cross-build.js
  node recover.js
  node postal-build.js
  node sights-build.js 8050 16
  node build.js
  node compile.js
  node --experimental-vm-modules smoke.js
  node size.js
  shasum -a 256 -c checksums.txt
)
mkdir -p dist
mv "$build"/dist/* dist/
