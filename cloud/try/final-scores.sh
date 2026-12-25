#!/bin/bash
# final-scores.sh   The finished geocode(), as it lies in packs/: addresses without and with a country, regional searches, large cities, traps. Tuning rows only.
big="node --max-old-space-size=8000"
$big packs/judge/score.ts packs/join/index.ts > /tmp/free 2>&1 &
$big packs/judge/score.ts packs/join/index.ts --given > /tmp/given 2>&1 &
$big packs/judge/cities.ts packs/join/index.ts > /tmp/cities 2>&1 &
node packs/judge/traps.ts packs/join/index.ts > /tmp/traps 2>&1 &
wait
for f in free given; do echo "== addresses, $f: $(tail -1 /tmp/$f)"; grep -E "^[A-Z][A-Z] +[0-9]" /tmp/$f | awk '$2 < 95 || $5 < 90 { printf "%s %s/%s  ", $1, $2, $6 }'; echo; done
echo "== cities"; tail -4 /tmp/cities | cut -c1-300; echo "== traps"; tail -14 /tmp/traps | cut -c1-200
