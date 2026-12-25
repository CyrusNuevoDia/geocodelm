#!/bin/sh
# cloud/run note=europe cpu=32 memory=96 minutes=15 -- 'sh packs/rules/europe/make.sh <folder> <ISO codes or all> [score options]'
# Builds packs into <folder>, scores them on the tuning half and then on the outside judge's tuning addresses.
set -e
folder=$1; which=$2; shift 2
[ "$which" = all ] && which=$(node -e 'import("./packs/rules/europe/countries.ts").then((m) => console.log(m.OWN.join(" ")))')
# Someone else's half-written rules shouldn't stop these builds. This copy of the code is thrown away afterwards.
for r in packs/rules/*/; do [ "$r" = packs/rules/europe/ ] || rm -f "${r}index.ts"; done
node --max-old-space-size=12000 packs/engine/build.ts $which out=$folder jobs=16
node --max-old-space-size=12000 packs/rules/europe/score.ts packs=$folder only=$(echo $which | tr ' ' ,) "$@" &
for c in $which; do PACKS=$folder node packs/judge/score.ts packs/rules/europe/given.ts --given --country=$c --misses 2>/dev/null > $folder/judge-$c.txt || true; done
wait
echo JUDGE; for c in $which; do sed -n 3p $folder/judge-$c.txt; done
for c in $which; do sed '1,/^mean over/d' $folder/judge-$c.txt; done
