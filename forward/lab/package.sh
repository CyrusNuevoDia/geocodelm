#!/bin/bash
# In the cloud: [PEOPLE=2000] package.sh <run> [none | sound=14 check=7 named=20000]   Builds the encoder's own package (forward/encoder) around a run's
# weights in /tmp, holds its engine to PyTorch, refits its judge, and scores it on dev. Nothing in forward/encoder changes.
# PEOPLE leaves out places with fewer, except each country's largest, for the 1 MB size. `none` builds no memory.
set -eo pipefail
run=$1; shift; memory=("$@"); [ $# = 0 ] && memory=(sound=14 check=7 named=20000)
cd "$(dirname "$0")/../.."; root=$PWD
export NODE_OPTIONS=--max-old-space-size=12000
w=/tmp/w; mkdir -p $w
if [ -z "$PEOPLE" ]; then
  for f in forward/lab/work/{train,validation,places,regions}.* forward/lab/work/vocabulary.json; do ln -sf "$root/$f" $w/; done
else  # the container's copy of places.ts, not the repo's
  cp forward/lab/work/vocabulary.json $w/
  perl -0pi -e 's/const places: Place\[\] = load\("places.jsonl"\)/const most = new Map<string, number>()\n  const all = load("places.jsonl")\n  for (const p of all) most.set(p.country, Math.max(most.get(p.country) ?? 0, p.population))\n  const places: Place[] = all.filter((p) => p.population >= +process.env.PEOPLE! || p.population === most.get(p.country))/; s/load\("aliases.jsonl"\)/load("aliases.jsonl").filter((a) => index.has(a.id))/' forward/encoder/places.ts
  grep -n "PEOPLE\|index.has" forward/encoder/places.ts
fi
cp forward/lab/work/"$run".pt $w/net.pt
rm -f forward/encoder/work; ln -s $w forward/encoder/work
(cd forward/lab && python export.py "$run" $w/net.weights)
echo "coded: $(brotli -q 11 -w 24 -c $w/net.weights | wc -c) bytes"
cd forward/encoder
[ -n "$PEOPLE" ] && node --max-old-space-size=20000 train/prep.ts
echo '{"up":[],"bias":[],"down":[],"skip":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"none":0}' > $w/judge0.json
node build.ts $w/net.weights /tmp/fit $w/judge0.json "${memory[@]}" fit
[ -n "$PEOPLE" ] || { python train/parity.py net && node train/parity.ts /tmp/fit; } || echo "parity check failed to run"
node train/collect.ts /tmp/fit 0.4 | tail -1
python train/judge.py $w/judge.json.out
mv $w/judge.json.out $w/fitted.json
node build.ts $w/net.weights /tmp/pkg $w/fitted.json "${memory[@]}"
ls -l /tmp/pkg/dist
node "$root/bench/score.ts" /tmp/pkg dev
echo "after brotli: $(for f in /tmp/pkg/dist/*; do brotli -q 11 -w 24 -c "$f" | wc -c; done | awk "{ s += \$1 } END { print s }") bytes"
mkdir -p "$root/forward/lab/work/packages/$run"; cp $w/fitted.json "$root/forward/lab/work/packages/$run/"
