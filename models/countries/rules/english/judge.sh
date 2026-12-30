#!/bin/bash
# bash models/countries/rules/english/judge.sh trial [US CA AU NZ]: real addresses, tuning half, country given.
export PACKS=datasets/packs/english/$1; shift
for c in ${@:-US CA AU NZ}; do node --max-old-space-size=6000 evals/countries/judge/score.ts models/countries/rules/english/given.ts --given --country=$c --misses > $PACKS/judge-$c.txt 2>&1 & done; wait
for c in ${@:-US CA AU NZ}; do echo "== $c"; cat $PACKS/judge-$c.txt; done
