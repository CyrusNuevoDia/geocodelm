#!/bin/bash
# cloud/run cpu=4 memory=32 minutes=8 note=region-names -- packs/names/more.sh
# The scores and the share of regions that agree, with the packs of data/packs/again/packs and its option/ put over packs/dist, before and after renaming.
set -e
mkdir -p /tmp/before /tmp/after
cp packs/dist/*.bin /tmp/before/; cp data/packs/again/packs/*.bin /tmp/before/; cp data/packs/again/packs/option/*.bin /tmp/before/
cp data/packs/again/named/*.bin /tmp/after/; cp data/packs/again/named-more/*.bin /tmp/after/; cp data/packs/again/named-more/option/*.bin /tmp/after/
for d in before after; do
  (PACKS=/tmp/$d node packs/judge/score.ts packs/engine/given.ts --given > /tmp/$d.judge) &
  (PACKS=/tmp/$d node packs/test/score.ts packs/engine/given.ts --given > /tmp/$d.test) &
  (PACKS=/tmp/$d node packs/names/measure.ts > /tmp/$d.regions) &
done
wait
for t in judge test; do cmp /tmp/before.$t /tmp/after.$t && echo "$t: the same output"; done
tail -1 /tmp/after.judge
for d in before after; do echo "$d: $(grep -E 'compared|same as reverse' /tmp/$d.regions | tr -d '\n')"; done
