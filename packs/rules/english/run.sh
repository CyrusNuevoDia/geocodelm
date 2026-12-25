#!/bin/bash
# cloud/run cpu=8 memory=32 minutes=10 note=english -- 'bash packs/rules/english/run.sh "US CA" [name=trial] [score options]'
# Builds these countries' packs into data/packs/english/<name>, scores them and leaves the tuning misses in misses-<country>.txt there.
countries=${1:-US CA AU NZ GB IE}; out=data/packs/english/${2:-trial}; shift 2
# This copy of the code is thrown away afterwards. Someone else's half-written rules shouldn't stop these builds.
rm -f $(ls packs/rules/*/index.ts | grep -v english)
mkdir -p "$out"
node packs/engine/build.ts $countries out="$out" 2>&1 | cut -c1-400
for c in $countries; do node --max-old-space-size=6000 packs/rules/english/score.ts "$out" $c --misses "$@" > "$out/misses-$c.txt" 2>&1 & done; wait
for c in $countries; do grep -v '^      ' "$out/misses-$c.txt"; done
