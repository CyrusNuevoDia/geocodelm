#!/bin/sh
# sh models/countries/rules/europe/make.sh <folder> <ISO codes or all> [score options]
# Builds packs into <folder>, scores them on the tuning half and then on the outside judge's tuning addresses.
set -e
folder=$1; which=$2; shift 2
[ "$which" = all ] && which=$(node -e 'import("./models/countries/rules/europe/countries.ts").then((m) => console.log(m.OWN.join(" ")))')
node --max-old-space-size=12000 models/countries/engine/build.ts rules=europe $which out=$folder jobs=16
node --max-old-space-size=12000 models/countries/rules/europe/score.ts packs=$folder only=$(echo $which | tr ' ' ,) "$@" &
for c in $which; do PACKS=$folder node evals/countries/judge/score.ts models/countries/rules/europe/given.ts --given --country=$c --misses 2>/dev/null > $folder/judge-$c.txt || true; done
wait
echo JUDGE; for c in $which; do sed -n 3p $folder/judge-$c.txt; done
for c in $which; do sed '1,/^mean over/d' $folder/judge-$c.txt; done
