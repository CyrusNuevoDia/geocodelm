#!/bin/bash
# In the cloud: without.sh <package folder> <out folder>   The same package without its villages, to pair the two.
set -e
cd "$(dirname "$0")/../.."
rm -rf "$2/dist"; mkdir -p "$2/dist"; cp -L "$1"/dist/* "$2/dist/"; rm "$2/dist/villages.bin" "$2/dist/index.js"
forward/both/bundle.sh "$2"
