#!/bin/bash
# models/landmarks/build/room.sh [out=models/landmarks/dist/packs]   Makes smaller packs of the countries whose own fill the 1,000,000 bytes, so that their sights fit beside them:
#   models/landmarks/build/room.sh
# Germany, China, Thailand and Iran lose rare spellings and hardly an answer. France and Pakistan do too, but below 850,000 France loses communes. Mexico and Indonesia lose hamlets with every byte:
# at 920,000 Mexico finds 91% of its villages instead of 96%, so they give up only a little. The USA would find 77% of its hamlets at 850,000 instead of 96%, and 40,000 bytes
# hold a quarter of the sights that people look up there. It keeps its pack, as do Russia and India, and their sights are a second file, see APART in build.ts.
set -e
out=${1:-models/landmarks/dist/packs}; raw=$(mktemp -d)
node models/countries/rules/asia/build/pack.ts CN limit=750000 out=$raw &
node models/countries/engine/build.ts DE TH IR limit=750000 out=$raw jobs=3 &
node models/countries/engine/build.ts MX ID limit=955000 out=$raw jobs=2 &
node models/countries/engine/build.ts FR PK limit=850000 out=$raw jobs=2 &
for job in $(jobs -p); do wait $job; done
mkdir -p $out; rm -f $out/*.bin
UV_THREADPOOL_SIZE=16 node models/countries/names/apply.ts $raw $out | jq -c '{country, before, after}'
