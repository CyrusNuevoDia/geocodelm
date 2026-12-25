#!/bin/bash
# check-world.sh <package folder>   Scores a package as it lies on the volume, on everything that's for tuning. Copies it first, since it may be rebuilt.
p=$1; cp -rL "$p/dist" /tmp/dist && mkdir -p /tmp/pkg && mv /tmp/dist /tmp/pkg/dist
echo "== $p, $(for f in /tmp/pkg/dist/*; do brotli -q 11 -w 24 -c "$f" | wc -c; done | awk '{ s += $1 } END { print s }') bytes after brotli"
node bench/score.ts /tmp/pkg > /tmp/dev 2>&1 & node bench/outside.ts /tmp/pkg > /tmp/outside 2>&1 & node bench/blanks.ts /tmp/pkg > /tmp/blanks 2>&1 &
node packs/judge/score.ts /tmp/pkg > /tmp/addresses 2>&1 & node extras/regions/test/score.ts /tmp/pkg > /tmp/regions 2>&1 & wait
grep -E 'forwardMean|rror' /tmp/dev; grep -E 'all forward|rror' /tmp/outside; grep -E '^  all |rror' /tmp/blanks; grep -E 'mean over|rror' /tmp/addresses /tmp/regions | sed 's/^.tmp.//'
