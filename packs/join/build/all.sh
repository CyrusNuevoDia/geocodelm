#!/bin/bash
# packs/join/build/all.sh [scores|costs] : builds the package and scores it (6 minutes), or times it with nothing else running (3 minutes). In the cloud:
#   cloud/run cpu=16 memory=56 minutes=12 note=join-packs -- packs/join/build/all.sh
# The packs and the router have their own builders (packs/engine/NOTES.md, packs/rules/*/NOTES.md, packs/router/NOTES.md). Results go to data/packs/join-packs/results.
set -e
export UV_THREADPOOL_SIZE=32
out=data/packs/join-packs/results; mkdir -p $out
node packs/join/build/build.ts | tee $out/build.txt
big="node --max-old-space-size=8000"
if [ "$1" = costs ]; then
  $big packs/join/build/visit.ts > $out/visit.txt 2>&1 || true
  node packs/join/build/memory.ts > $out/memory.txt 2>&1 || true
  packs/join/build/engines.sh packs/join/dist > $out/engines.txt 2>&1 || true
  tail -n 60 $out/{visit,memory,engines}.txt
else
  node packs/join/build/build.ts world=forward/final/bench-2mb out=packs/join/bench/dist > /dev/null
  $big packs/join/build/compare.ts forward/both/10mb forward/table/5mb > $out/compare.txt 2>&1 &
  $big packs/judge/score.ts packs/join/index.ts --given > $out/judge-given.txt 2>&1 & given=$!
  $big packs/judge/score.ts packs/join/index.ts > $out/judge.txt 2>&1 & judge=$!
  $big packs/judge/cities.ts packs/join/index.ts > $out/cities.txt 2>&1 &
  node packs/judge/traps.ts packs/join/index.ts > $out/traps.txt 2>&1 &
  packs/join/build/bench.sh packs/join/bench forward/both/10mb > $out/bench.txt 2>&1 &
  wait $given $judge || true
  $big packs/join/build/table.ts > $out/table.txt 2>&1 || true
  wait || true
  tail -n 70 $out/{compare,judge-given,judge,cities,traps,table,bench}.txt data/packs/join-packs/table.md
fi
sleep 2
