#!/bin/bash
# packs/router/build/again.sh <name> <known> <out.bin> [training options] : trains one router and says everything about it. Needs a GPU and cpu=16.
set -e
name=$1 known=$2 out=$3; shift 3
D=data/packs/router M=data/packs/router/models
[ "$(ls $D/train-again | wc -l)" -ge 288 ] || { echo "train-again isn't complete"; exit 1; }
[ $# = 0 ] || python packs/router/build/train.py out=$name levels=2 span=2.0 hidden=192 "$@"
bash packs/router/build/finish.sh $name $known $out
