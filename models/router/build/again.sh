#!/bin/bash
# models/router/build/again.sh <name> <known> <out.bin> [training options] : trains one router and says everything about it. Needs a GPU and cpu=16.
set -e
name=$1 known=$2 out=$3; shift 3
D=datasets/packs/router M=datasets/packs/router/models
[ "$(ls $D/train-again | wc -l)" -ge 288 ] || { echo "train-again isn't complete"; exit 1; }
[ $# = 0 ] || python models/router/build/train.py out=$name levels=2 span=2.0 hidden=192 "$@"
bash models/router/build/finish.sh $name $known $out
