#!/bin/bash
# In the cloud, with a GPU: known.sh <weights.pt>   ->   work/known/<hash of the file>: the weights as the runtime reads them, and how
# sure they are of every alias in data/train and data/release. Does nothing if that's there already.
set -e
cd "$(dirname "$0")"
weights=$(realpath "../../$1")
known=work/known/$(sha256sum "$weights" | cut -c1-10)
[ -f "$known/sure.release.bin" ] && exit
part=/tmp/known; mkdir -p $part
python ../lab/export.py "${weights%.pt}" $part/weights.bin
node train/aliases.ts ../../data/train $part/train & one=$!
node train/aliases.ts ../../data/release $part/release & two=$!
wait $one; wait $two
python train/doubt.py "$weights" $part/train $part/sure.train.bin $part/release $part/sure.release.bin
echo "$1" > $part/from
# These have seen the names that the judge has to learn on, so chain.sh wants a judge from other weights.
python -c "import sys, torch; sys.exit(not torch.load(sys.argv[1], map_location='cpu')['config'].get('final'))" "$weights" && touch $part/saw-validation
# Several sizes may be making this at once.
draft=$known.$RANDOM$RANDOM
mkdir -p $draft; cp $part/weights.bin $part/sure.*.bin $part/from $draft/
[ -f $part/saw-validation ] && cp $part/saw-validation $draft/
mv -T $draft "$known" || rm -r $draft
