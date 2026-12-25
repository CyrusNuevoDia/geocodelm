#!/bin/sh
# record.sh   ->   adds the runs finished since last time to results.tsv, from work/<run>.json on the volume
cd "$(dirname "$0")"
./go.sh record - 3 'python record.py'
tr '\r' '\n' < work/logs/record.log | sed -n 's/^ROW|//p' | tr '|' '\t' | while IFS= read -r line; do cut -f2 results.tsv | grep -qxF "$(echo "$line" | cut -f2)" || echo "$line" >> results.tsv; done
