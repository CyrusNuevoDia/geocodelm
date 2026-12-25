#!/bin/bash
# world-final.sh <name>   Builds the package and asks it the held half of every world test, once a version. Results go to data/world/final/<name>, and never over another's.
#   BEFORE=<name> compares with an earlier version, search by search. BASE=<module> also scores that version on the sets it hasn't been scored on.
set -e
w=data/world; o=$w/final/$1; [ -n "$1" ] && [ ! -e $o ] || { echo "$o is there already, or no name was given"; exit 1; }
# services.ts would ask the public services for whatever is missing.
node -e '
const { createHash } = require("crypto"), { readFileSync } = require("fs"), order = (q) => createHash("sha256").update(`services:${q}`).digest("hex")
const rows = readFileSync("data/world/searches-held.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => !r.doubt).sort((a, b) => (order(a.query) < order(b.query) ? -1 : 1)).slice(0, 500)
for (const n of ["photon", "nominatim"]) { const saved = JSON.parse(readFileSync(`data/world/services-${n}.json`, "utf8")), missing = rows.filter((r) => !(r.query in saved)).length; console.log(n, rows.length, "searches,", missing, "not cached"); if (missing) process.exit(1) }'
mkdir -p $o
if [ -n "$BEFORE" ] && [ ! -e $w/final/$BEFORE ]; then mkdir -p $w/final/$BEFORE; for k in held held--given searches; do cp $w/right-$k-final.json $w/final/$BEFORE/$k.json; cp $w/final-$k.txt $w/final/$BEFORE/$k.txt; done; fi
node packs/join/build/build.ts | tail -2 | cut -c1-300
s() { node --max-old-space-size=6000 bench/world/score.ts $1 $w/$2.jsonl $4 --save=$w/final/$3.json > $w/final/$3.txt; }
s packs/join addresses-held $1/held & s packs/join addresses-held $1/held--given --given & s packs/join searches-held $1/searches & wait
for f in sights sights-town lookups; do s packs/join $f-held $1/$f & [ -z "$BASE" ] || s $BASE $f-held $BEFORE/$f & done; wait
for v in $BEFORE $1; do for f in held held--given searches sights sights-town lookups; do echo "## $v $f"; sed -n 2,5p $w/final/$v/$f.txt; done; done
echo "## searches by kind"; grep -A6 -i 'kind' $o/searches.txt | head -12
python3 - $BEFORE $1 <<'P'
import json, sys
a, b = sys.argv[1:]
for k in ("held", "held--given", "searches", "sights", "sights-town", "lookups"):
    x, y = (json.load(open(f"data/world/final/{v}/{k}.json")) for v in (a, b))
    print(k, "only the old one right", sum(p > q for p, q in zip(x, y)), "only the new one", sum(p < q for p, q in zip(x, y)), "of", len(x), len(y))
P
cp $o/searches.json $w/right-searches-final.json
for n in photon nominatim; do node bench/world/services.ts $n; done
