#!/bin/bash
# On the Mac: trial.sh <tag> <weights.pt> [build.ts option=value...]   Builds a benchmark package with its own judge, and leaves it on the volume in
# forward/both/work/<tag>, away from the packages in forward/both. compare.sh scores it. known.sh has to have run on the weights.
cd "$(dirname "$0")/../.." || exit 1
tag=$1; weights=$2; shift; shift
exec forward/final/go.sh "build-$tag" cpu=48 memory=110 minutes=15 -- "SHARDS=44 SCALE=3 FAST=1 forward/both/chain.sh $weights $tag benchmark $*"
