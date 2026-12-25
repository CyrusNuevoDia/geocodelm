#!/bin/sh
# made.sh <package> <small package> [--misses]   Makes src/made/words.ts and src/made/weights.ts, and leaves copies in data/text/made, from where
# cloud/get fetches them. The small package is one with an empty memory.bin, such as forward/both's of 5 MB.
set -e
cd "$(dirname "$0")/../../.."
mkdir -p extras/text/src/made data/text/made
node extras/text/build/words.ts "$1"
node --max-old-space-size=6000 extras/text/build/learn.ts "$1" "$2" --list
node extras/text/build/ask.ts "$1" full
node extras/text/build/ask.ts "$2" small
node --max-old-space-size=6000 extras/text/build/learn.ts "$1" "$2" $3
cp extras/text/src/made/*.ts data/text/made/
