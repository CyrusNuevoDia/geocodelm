#!/bin/bash
# world-final.sh   Builds the package and asks it the held half of the world test. Run once a version.
w=data/world
node packs/join/build/build.ts | tail -3
n="node --max-old-space-size=6000 bench/world/score.ts packs/join"
$n $w/addresses-held.jsonl --save=$w/right-held-final.json > $w/final-held.txt &
$n $w/addresses-held.jsonl --given --save=$w/right-held--given-final.json > $w/final-held--given.txt &
$n $w/searches-held.jsonl --save=$w/right-searches-final.json > $w/final-searches.txt &
packs/join/build/engines.sh packs/join/dist > $w/engines.txt 2>&1 &
node cloud/try/bad-input.mjs > $w/bad-input.txt 2>&1 &
wait
for f in final-held final-held--given final-searches; do echo "## $f"; sed -n '1,/by country/p' $w/$f.txt; done
tail -5 $w/engines.txt; tail -4 $w/bad-input.txt
python3 - <<'P'
import json, math
rows = {k: [json.loads(l) for l in open(f"data/world/{f}-held.jsonl")] for k, f in (("held", "addresses"), ("held--given", "addresses"), ("searches", "searches"))}
for k, r in rows.items():
    a, b = (json.load(open(f"data/world/right-{k}-{v}.json")) for v in ("base", "final"))
    print(k, "only the old one right", sum(x > y for x, y in zip(a, b)), "only the new one", sum(x < y for x, y in zip(a, b)), "of", len(r), len(a), len(b))
P
