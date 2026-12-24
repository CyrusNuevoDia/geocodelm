#!/bin/bash
# What today's packages, and the crude rule with one country's data, get on the tuning addresses.
for p in data/check/M0 forward/both/10mb forward/table/5mb; do node packs/judge/score.ts $p > /tmp/$(basename $(dirname $p))-$(basename $p) 2>&1 & done
node -e 'const fs=require("fs"),n={};const r=fs.readFileSync("data/addresses/tuning.jsonl","utf8").trimEnd().split("\n").map(JSON.parse).filter(x=>x.sample=="address"&&(n[x.country]=(n[x.country]||0)+1)<=100);fs.writeFileSync("/tmp/rows.json",JSON.stringify(r))'
python3 cloud/try/ceiling.py /tmp/rows.json > /tmp/crude 2>&1 &
wait
for f in /tmp/check-M0 /tmp/both-10mb /tmp/table-5mb; do echo "== $f"; cat $f; done
echo "== crude rule, country given"; grep -E 'mean over|searches|rror' /tmp/crude
