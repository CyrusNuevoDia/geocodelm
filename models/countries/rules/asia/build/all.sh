#!/bin/sh
# Builds all six packs side by side: models/countries/rules/asia/build/all.sh [out=...]. Needs datasets/packs/asia/{rows,posts}.tsv from try/survey.py.
set -e
python3 models/countries/rules/asia/build/characters.py | head -1
node --max-old-space-size=20000 models/countries/rules/asia/build/places.ts | rg '^[A-Z0-9]|nothing|nobody|moved'
for c in JP TW HK MO KR; do node --max-old-space-size=8000 models/countries/rules/asia/build/pack.ts $c "$@" & done
node --max-old-space-size=16000 models/countries/rules/asia/build/pack.ts CN "$@"
wait
