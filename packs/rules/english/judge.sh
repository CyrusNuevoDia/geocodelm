#!/bin/bash
# cloud/run cpu=8 memory=32 minutes=8 note=english -- 'bash packs/rules/english/judge.sh trial [US CA AU NZ]': real addresses, tuning half, country given.
export PACKS=data/packs/english/$1; shift
for c in ${@:-US CA AU NZ}; do node --max-old-space-size=6000 packs/judge/score.ts packs/rules/english/given.ts --given --country=$c --misses > $PACKS/judge-$c.txt 2>&1 & done; wait
for c in ${@:-US CA AU NZ}; do echo "== $c"; cat $PACKS/judge-$c.txt; done
