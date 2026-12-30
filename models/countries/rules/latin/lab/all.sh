#!/bin/sh
# sh models/countries/rules/latin/lab/all.sh <name>: builds our packs into datasets/packs/latin/<name> and scores them on every tuning set, on a machine with 16 cores.
name=$1; dir=datasets/packs/latin/$name; shift
sh models/countries/rules/latin/lab/build.sh $dir 14 "$@" > /tmp/build 2>&1; cut -c1-230 /tmp/build | grep -E 'rror|FAILED|"(MX|BR|ES|PE)"'
for c in MX BR CO CL UY ES PT; do PACKS=$dir node evals/countries/judge/score.ts models/countries/rules/latin/lab/packs.ts --given --country=$c --misses > /tmp/judge.$c 2>&1 & done
node models/countries/rules/latin/score.ts $dir --misses > /tmp/all 2>&1 &
wait
cat /tmp/all; echo "== judge"; for c in MX BR CO CL UY ES PT; do grep -E "^$c +[0-9]" /tmp/judge.$c || tail -3 /tmp/judge.$c; done
echo "== judge misses"; grep -hE '^  [A-Z][A-Z] ' /tmp/judge.*
echo '== asked'; sh models/countries/rules/latin/lab/asked.sh $dir
