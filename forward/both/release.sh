#!/bin/bash
# release.sh <weights.pt> <1mb|2mb|5mb|10mb> [benchmark|release] [option=value...]   From weights to a finished package and its scores, all on Modal.
#
# Run it from anywhere, side by side for several sizes. The weights' path is relative to the repo, as they lie on the volume. "benchmark"
# (the default) stores data/train's names, for bench/score.ts, and goes to <size>/dist. "release" stores every name we know, for people to
# install, goes to <size>/release/dist, and is only scored on real searches and blanks. Fetch either with cloud/get.
# The options are build.ts's and override the split below. judge=<file> skips the fitting, and has to be there for weights that were
# trained on the validation names too.
cd "$(dirname "$0")/../.." || exit 1
weights=$1; size=$2; mode=${3:-benchmark}; shift; shift; shift
case "$mode" in benchmark) out=forward/both/$size ;; release) out=forward/both/$size/release ;; *) size= ;; esac
# How each size spends its bytes, and the weights it was chosen for (NOTES.md has the trials).
case "$size" in
  1mb) split="budget=1000 memory=0 named=1000000 bits=11 step=1 places=156000" ;; # about 150 KB of weights: tiny64
  2mb) split="budget=2000 memory=0 named=1000000 bits=11 step=1" ;; # about 430 KB: small2L
  5mb) split="budget=5000 memory=0 named=1000000" ;; # up to about 2,000 KB: mid5L has 1,120
  10mb) split="budget=10000" ;; # up to about 4,500 KB: everything fits
  *) sed -n 2,9p "$0" >&2; exit 2 ;;
esac

# cloud/run starts over when somebody saves a file while the repo is being copied, but not when somebody deletes one.
log=$(mktemp)
job() {
  for try in 1 2 3 4 5; do
    cloud/run note=both "$@" 2>&1 | tee "$log"; code=${PIPESTATUS[0]}
    grep -q _create_all_objects "$log" || return "$code"
    sleep "$try"
  done
  return 1
}
job gpu=H100 cpu=6 memory=32 minutes=8 -- "forward/both/known.sh $weights" || exit 1
job cpu=48 memory=110 minutes=15 -- "SHARDS=44 SCALE=3 forward/both/chain.sh $weights $size-$mode $mode $split $* && rm -rf $out/dist && mkdir -p $out/dist && cp forward/both/work/$size-$mode/dist/* $out/dist/"
