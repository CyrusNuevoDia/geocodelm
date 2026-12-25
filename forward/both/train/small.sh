#!/bin/sh
# small.sh <name> <train.py options...>: trains a smaller net with a private copy of forward/lab, into forward/both/work/weights.
set -e
name=$1; shift
root=$(pwd); mkdir -p /tmp/lab forward/both/work/weights
cp forward/lab/*.py /tmp/lab/; mkdir -p /tmp/lab/work
for f in forward/lab/work/*.bin forward/lab/work/vocabulary.json; do cp "$f" /tmp/lab/work/; done
cd /tmp/lab
python -u train.py out="$name" "$@"
python export.py "$name.average" "work/$name.weights" || python export.py "$name" "work/$name.weights"
cp work/"$name".pt work/"$name".average.pt work/"$name".weights work/"$name".json "$root/forward/both/work/weights/"
ls -l "$root/forward/both/work/weights/"; brotli -c "work/$name.weights" | wc -c
