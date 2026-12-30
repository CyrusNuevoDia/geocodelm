#!/bin/bash
# models/router/build/judge.sh <router.bin> : how often the right country is first, in two and in three on the real addresses of evals/countries/judge, by country.
# MODULE=models/router/build/table.ts asks the table without a network instead.
for r in 1 2 3; do RANK=$r ROUTER=$1 node --max-old-space-size=9000 evals/countries/judge/score.ts ${MODULE:-models/router/build/judge.ts} > /tmp/judge-$r & done; wait
for r in 1 2 3; do awk 'NR > 2 && NF > 6 && $1 ~ /^[A-Z][A-Z]$/ {print $1, 100 - $(NF - 2)}' /tmp/judge-$r > /tmp/ranks-$r; done
paste -d " " /tmp/ranks-1 /tmp/ranks-2 /tmp/ranks-3 | awk '{printf "%s %.1f %.1f %.1f\n", $1, $2, $2 + $4, $2 + $4 + $6; a += $2; b += $2 + $4; c += $2 + $4 + $6; n++} END {printf "judge, mean over %d countries: first %.1f, in two %.1f, in three %.1f\n", n, a / n, b / n, c / n}'
