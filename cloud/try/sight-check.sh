#!/bin/bash
# cloud/try/sight-check.sh   What must not get worse with sights, and what should get better, on tuning rows only.
big="node --max-old-space-size=7000"
for f in sights sights-town addresses; do $big bench/world/score.ts packs/join/index.ts data/world/$f-tuning.jsonl > /tmp/$f.txt 2>&1 & done
node packs/judge/traps.ts packs/join/index.ts > /tmp/traps.txt 2>&1 &
$big packs/judge/cities.ts packs/join/index.ts > /tmp/cities.txt 2>&1 &
$big packs/test/score.ts packs/join/index.ts > /tmp/test.txt 2>&1 &
$big packs/test/score.ts packs/join/index.ts --given > /tmp/test-given.txt 2>&1 &
$big packs/join/build/compare.ts > /tmp/compare.txt 2>&1 &
wait
for f in sights sights-town addresses; do echo "== $f"; sed -n 2,5p /tmp/$f.txt; done
echo "== traps"; grep -E ' of ' /tmp/traps.txt; echo "== cities"; grep -E '%' /tmp/cities.txt | head -5
for f in test test-given; do echo "== $f"; grep -iE '^ *(all|total)|weigh' /tmp/$f.txt | head; done
echo "== compare"; head -60 /tmp/compare.txt
