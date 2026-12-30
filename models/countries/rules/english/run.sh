#!/bin/bash
# bash models/countries/rules/english/run.sh "US CA" [name=trial] [score options]
# Builds these countries' packs into datasets/packs/english/<name>, scores them and leaves the tuning misses in misses-<country>.txt there.
countries=${1:-US CA AU NZ GB IE}; out=datasets/packs/english/${2:-trial}; shift 2
mkdir -p "$out"
node models/countries/engine/build.ts rules=english $countries out="$out" 2>&1 | cut -c1-400
for c in $countries; do node --max-old-space-size=6000 models/countries/rules/english/score.ts "$out" $c --misses "$@" > "$out/misses-$c.txt" 2>&1 & done; wait
for c in $countries; do grep -v '^      ' "$out/misses-$c.txt"; done
