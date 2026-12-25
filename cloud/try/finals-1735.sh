#!/bin/bash
# finals-1735.sh reverse|router   Checks the finished reverse packages, or the router, as they lie on the volume.
if [ "$1" = reverse ]; then
  for s in 1mb 2mb 5mb 10mb; do (cp -rL reverse/final/$s /tmp/$s; echo "== reverse/final/$s, $(for f in /tmp/$s/dist/*; do brotli -q 11 -w 24 -c "$f" | wc -c; done | awk '{ s += $1 } END { print s }') bytes"; node --max-old-space-size=7000 bench/reverse.ts /tmp/$s 2>&1) > /tmp/out-$s & done; wait; cat /tmp/out-*
else
  mkdir -p /tmp/r; cp packs/router/dist/router.bin /tmp/r/; echo "router $(brotli -q 11 -w 24 -c /tmp/r/router.bin | wc -c) bytes"; node packs/judge/traps.ts /tmp/r/router.bin
  bash packs/router/build/judge.sh /tmp/r/router.bin
fi
