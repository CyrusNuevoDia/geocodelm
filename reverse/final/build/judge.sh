#!/bin/bash
# bash reverse/final/build/judge.sh <package folder> [<package folder to compare with>]   Every test. 16 cores, 48 GB, 3 minutes.
cd "$(dirname "$0")/../../.."
new=$1 old=$2 log=$(mktemp -d)
node bench/reverse.ts $new dev ${old:+--against $old} > $log/dev 2>&1 &
node bench/reverse.ts $new dev-large processes=6 ${old:+--against $old} > $log/large 2>&1 &
node reverse/final/test/score.ts $new processes=4 --misses ${old:+--against $old} > $log/regions 2>&1 &
wait
python reverse/final/build/strips.py $new > $log/strips 2>&1
for t in dev large; do echo "--- $t"; grep -vE '^\s*$' $log/$t | grep -vE 'points judged' ; done
echo "--- regions"; grep -vE '^(areas|lists|tiny) [A-Z]' $log/regions
echo "--- strips"; cat $log/strips
mkdir -p data/regions/final/misses; cp $log/regions "data/regions/final/misses/$(echo $new | tr / _).txt"
