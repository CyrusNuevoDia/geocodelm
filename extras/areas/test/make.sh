#!/bin/bash
# cloud/run cpu=4 memory=16 minutes=4 note=test-areas -- 'bash extras/areas/test/make.sh'
# Rebuilds the rows, checks their truth against other sources, and proves that the test can fail.
set -eo pipefail
here=extras/areas/test out=data/areas-test
# Every country and first-level region in GeoNames, with its other names.
[ -s $out/areas.tsv ] || { mkdir -p $out && unzip -p data/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' '$8 ~ /^(PCL|PCL[DFISX]|PCLIX|TERR|ADM1)$/' > $out/areas.tsv; }
python $here/boxes.py
node --max-old-space-size=8000 $here/rows.ts
(cd $out && sha256sum areas.tsv overture.jsonl areas.json tuning.jsonl held.jsonl)
node $here/cldr.ts > /tmp/cldr.json
python $here/check.py /tmp/cldr.json
for proof in perfect empty point town; do echo; echo "== $proof"; node $here/score.ts $here/proof/$proof.ts; done
echo; echo "== perfect and empty on the held half"
for proof in perfect empty; do node $here/score.ts $here/proof/$proof.ts --held; done
