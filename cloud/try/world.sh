#!/bin/bash
# world.sh   Builds the typed addresses, then scores the package as it was (packs/join/dist) and as it is now. The new version is scored on the tuning half only.
w=data/world
python3 bench/world/addresses.py > $w/built.txt || exit 1; cat $w/built.txt
n="node --max-old-space-size=6000 bench/world/score.ts"
if [ -z "$NEW" ]; then
  $n packs/join $w/addresses-held.jsonl --save=$w/right-held-base.json > $w/base-held.txt &
  $n packs/join $w/addresses-held.jsonl --given --save=$w/right-held--given-base.json > $w/base-held--given.txt &
  $n packs/join $w/addresses-tuning.jsonl > $w/base-tuning.txt &
  $n packs/join $w/addresses-tuning.jsonl --given > $w/base-tuning--given.txt &
fi
$n packs/join/index.ts $w/addresses-tuning.jsonl --misses > $w/s1-open.txt &
$n packs/join/index.ts $w/addresses-tuning.jsonl --given --misses > $w/s1-given.txt &
wait
for f in ${NEW:-base-held base-held--given base-tuning base-tuning--given} s1-open s1-given; do [ -f $w/$f.txt ] && { echo "## $f"; grep -v ^MISS $w/$f.txt | sed -n '1,/by country/p'; }; done
