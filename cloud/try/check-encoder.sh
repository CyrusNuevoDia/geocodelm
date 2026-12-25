#!/bin/bash
# check-encoder.sh <run> [none | sound=14 check=7 named=20000]   Rebuilds the encoder's own package from a run's weights and the judge fitted for it (forward/lab/package.sh fits it
# but keeps no package), keeps it in data/check/<run>, and scores it on everything that's for tuning.
set -eo pipefail
run=$1; shift; memory=("$@"); [ $# = 0 ] && memory=(sound=14 check=7 named=20000)
root=$PWD; w=/tmp/w; mkdir -p $w; export NODE_OPTIONS=--max-old-space-size=12000
for f in forward/lab/work/{train,validation,places,regions}.* forward/lab/work/vocabulary.json; do ln -sf "$root/$f" $w/; done
cp forward/lab/work/"$run".pt $w/net.pt
rm -f forward/encoder/work; ln -s $w forward/encoder/work
(cd forward/lab && python export.py "$run" $w/net.weights)
(cd forward/encoder && node build.ts $w/net.weights /tmp/pkg "$root/forward/lab/work/packages/$run/fitted.json" "${memory[@]}")
rm -rf data/check/"$run"; mkdir -p data/check/"$run"; cp -r /tmp/pkg/dist data/check/"$run"/
echo "after brotli: $(for f in /tmp/pkg/dist/*; do brotli -q 11 -w 24 -c "$f" | wc -c; done | awk '{ s += $1 } END { print s }') bytes"
node bench/score.ts /tmp/pkg > /tmp/dev 2>&1 &
node extras/regions/test/score.ts /tmp/pkg > /tmp/regions 2>&1 &
node bench/outside.ts /tmp/pkg > /tmp/outside 2>&1 &
node bench/blanks.ts /tmp/pkg > /tmp/blanks 2>&1 &
wait
for f in dev regions outside blanks; do echo "== $f"; cat /tmp/$f; done
