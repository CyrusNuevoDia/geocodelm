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
  node build.js
  node sights-build.js
  node assemble.js
  node compile.js
  node --experimental-vm-modules smoke.js
  shasum -a 256 -c checksums.txt
)
mkdir -p dist
mv "$build"/dist/* dist/
