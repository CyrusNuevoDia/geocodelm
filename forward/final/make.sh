#!/bin/bash
# On the Mac: make.sh <1mb|2mb|5mb|10mb|10mb-villages>...   Builds the final packages on Modal, side by side, and scores them.
#
# bench-<name> stores the names in data/train and is the one bench/score.ts may score. <name> is the release, which stores every name.
# The release takes the benchmark package's judge, because a judge can only learn on names that nothing in its package has seen.
cd "$(dirname "$0")/../.." || exit 1
final=forward/final
one() {
  name=$1; table=$final/table-${name%-villages}; bench=; release=
  case "$name" in
    1mb) weights=forward/both/work/weights/tiny64.pt; split="budget=1000 memory=0 named=1000000 bits=11 step=1 places=156000" ;;
    2mb) weights=forward/both/work/weights/small2L.pt; split="budget=2000 memory=0 named=1000000 bits=11 step=1" ;;
    5mb) weights=data/weights/5mb-alike.pt; split="budget=5000 memory=0 named=1000000" ;;
    10mb) weights=data/weights/5mb-alike.pt; split="budget=10000" ;;
    10mb-villages) weights=data/weights/5mb-alike.pt; split="budget=10000"
      stores=$final/work/villages
      for set in benchmark-local release-local; do
        $final/go.sh "$set-2400" cpu=8 memory=28 minutes=15 -- "mkdir -p $stores; [ -f $stores/$set-2400.bin ] || node --max-old-space-size=20000 forward/places/build.ts $set 2400 $stores/$set-2400.bin model=$set-3000" &
      done
      wait
      bench="villages=../../$stores/benchmark-local-2400.bin"; release="villages=../../$stores/release-local-2400.bin" ;;
    *) echo "no such package: $name" >&2; return 2 ;;
  esac
  $final/go.sh "known-$name" gpu=H100 cpu=6 memory=32 minutes=8 -- "forward/both/known.sh $weights" || return 1
  $final/go.sh "make-$name" cpu=48 memory=110 minutes=20 -- "export SHARDS=44 SCALE=3 FAST=1; set -e
    forward/both/chain.sh $weights final-$name benchmark $split $bench
    forward/both/chain.sh $weights final-$name-release release $split $release judge=forward/both/work/final-$name/dist/judge.json
    for pair in bench-$name:final-$name $name:final-$name-release; do
      rm -rf $final/\${pair%:*}/dist; mkdir -p $final/\${pair%:*}/dist; cp forward/both/work/\${pair#*:}/dist/* $final/\${pair%:*}/dist/
    done" || return 1
  $final/go.sh "score-bench-$name" cpu=48 memory=80 minutes=14 -- "$final/score.sh bench-$name $final/bench-$name --against $table" &
  $final/go.sh "score-release-$name" cpu=48 memory=80 minutes=14 -- "SKIP=large $final/score.sh release-$name $final/$name" &
  $final/go.sh "runtime-release-$name" cpu=4 memory=8 minutes=10 -- "node bench/runtime/measure.ts $final/$name" &
  wait
}
for name in "$@"; do one "$name" & done
wait
