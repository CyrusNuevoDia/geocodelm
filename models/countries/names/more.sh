#!/bin/bash
# models/countries/names/more.sh
# The scores and the share of regions that agree, with the packs of datasets/packs/again/packs and its option/ put over models/countries/dist, before and after renaming.
set -e
mkdir -p /tmp/before /tmp/after
cp models/countries/dist/*.bin /tmp/before/; cp datasets/packs/again/packs/*.bin /tmp/before/; cp datasets/packs/again/packs/option/*.bin /tmp/before/
cp datasets/packs/again/named/*.bin /tmp/after/; cp datasets/packs/again/named-more/*.bin /tmp/after/; cp datasets/packs/again/named-more/option/*.bin /tmp/after/
for d in before after; do
  (PACKS=/tmp/$d node evals/countries/judge/score.ts models/countries/engine/given.ts --given > /tmp/$d.judge) &
  (PACKS=/tmp/$d node evals/countries/test/score.ts models/countries/engine/given.ts --given > /tmp/$d.test) &
  (PACKS=/tmp/$d node models/countries/names/measure.ts > /tmp/$d.regions) &
done
wait
for t in judge test; do cmp /tmp/before.$t /tmp/after.$t && echo "$t: the same output"; done
tail -1 /tmp/after.judge
for d in before after; do echo "$d: $(grep -E 'compared|same as reverse' /tmp/$d.regions | tr -d '\n')"; done
