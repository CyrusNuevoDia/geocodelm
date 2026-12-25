#!/bin/bash
# packs/router/build/finish.sh <trained name> <KB of names> <out.bin> : packs a trained network with known-<KB>.bin, fits its weights, and prints size, tuning scores, judge and traps.
name=$1 known=$2 out=$3 M=data/packs/router/models file=$1-$2
python packs/router/build/model.py $name known-$known $file
mkdir -p "$(dirname $out)" /tmp/x
node packs/router/build/fit.ts $M/$file.bin --bar=${BAR:-0.2} --kinds > /tmp/fit.txt
cp $M/$file.bin $out; cp $out /tmp/x/router.bin
echo "$file: $(brotli -c -q 11 --lgwin=24 $out | wc -c) bytes after brotli, $(wc -c < $out) before, at $out"
bash packs/router/build/judge.sh $out | tee /tmp/judge.txt | tail -1
grep -v "^  \|^judge" /tmp/fit.txt
node packs/judge/traps.ts /tmp/x/router.bin
tr '\n' ';' < /tmp/judge.txt; echo
grep "^  [a-z]" /tmp/fit.txt | head -${KINDS:-0}
