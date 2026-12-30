#!/bin/bash
# models/router/build/join.sh <router.bin> <tag> scores a router with the checked-in weights for paired.ts.
set -eu
export ROUTER=${1:?expected a router path} out=datasets/packs/again/join/${2:?expected a tag}
mkdir -p "$out"
rm -f "$out"/{judge,test}-??.{txt,err}
export OMP_NUM_THREADS=$(( $(nproc) < 30 ? $(nproc) : 30 ))
cp packages/forward/src/weights.ts "$out/weights.ts"
judge="AT AU BE BR CA CH CL CO CZ DE DK EE ES FI FO FR GL HK HR IS IT JP LI LU MX NL NO NZ PF PL PT RS SI SK TW US UY"
tested=$(node --input-type=module -e 'import { rows } from "./evals/countries/test/rows.ts"; console.log([...new Set(rows.map((r) => r.country))].join(" "))')
{ for c in $judge; do echo judge $c; done; for c in $tested; do echo test $c; done; } | xargs -P 30 -L 1 bash -c '
  node --max-old-space-size=5000 "evals/countries/$0/score.ts" packages/forward/src/local.ts --country="$1" --misses > "$out/$0-$1.txt" 2> "$out/$0-$1.err"
'
node evals/countries/judge/traps.ts packages/forward/src/local.ts | tail -40
