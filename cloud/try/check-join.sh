#!/bin/bash
# check-join.sh <package folder> <addresses|cities|rest>   Scores geocode() as it lies on the volume, without a country. A copy is used, since it may be rebuilt.
mkdir -p /tmp/pkg && cp -rL "$1/dist" /tmp/pkg/dist; ls /tmp/pkg/dist | head -20 | tr '\n' ' '; ls /tmp/pkg/dist/files | wc -l
N="node --max-old-space-size=20000"
case $2 in
  addresses) $N packs/judge/score.ts /tmp/pkg 2>&1 | tail -47 ;;
  cities) $N packs/judge/cities.ts /tmp/pkg 2>&1 | head -44 ;;
  rest) $N packs/judge/traps.ts /tmp/pkg > /tmp/traps 2>&1 & $N packs/test/score.ts /tmp/pkg > /tmp/test 2>&1 & $N bench/blanks.ts /tmp/pkg > /tmp/blanks 2>&1 & wait
    tail -25 /tmp/traps; grep -E '^  all |rror' /tmp/blanks; grep -iE 'pooled|mean over|rror' /tmp/test | head -30 ;;
esac
