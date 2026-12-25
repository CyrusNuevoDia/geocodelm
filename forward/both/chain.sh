#!/bin/bash
# In the cloud: chain.sh <weights.pt> <tag> <benchmark|release> [option=value...]   From weights to a scored package, for release.sh and for trying splits.
#
# The options are build.ts's, and judge=<file> skips the fitting. Leaves work/<tag>/dist, and the scores beside it in work/<tag>/*.txt.
# FAST=1 stops after the judge's own report, which scores all of dev as bench/score.ts does. SCALE sets how many searches the judge
# learns from, and DEV=large scores ten times as many.
set -eo pipefail
cd "$(dirname "$0")"
weights=$(realpath "../../$1"); tag=$2; mode=$3; shift 3
options=(); for o in "$@"; do case "$o" in judge=*) judge=$(realpath "../../${o#judge=}") ;; *) options+=("$o") ;; esac; done
began=$(date +%s); say() { echo "[$(($(date +%s) - began)) s] $*"; }
export NODE_OPTIONS=--max-old-space-size=8000
tmp=/tmp/both/$tag; out=work/$tag; mkdir -p "$tmp" "$out"

known=work/known/$(sha256sum "$weights" | cut -c1-10)
[ -f "$known/sure.release.bin" ] || { echo "run known.sh on $weights first" >&2; exit 1; }

[ -z "$judge" ] && [ -f "$known/saw-validation" ] && { echo "$weights has learned the validation names, so a judge fitted on them would trust it too much. Pass judge=<judge.json of a build from weights that haven't>" >&2; exit 1; }

data=train; [ "$mode" = release ] && data=release
node build.ts "$known/weights.bin" "$tmp/final" "train=../../data/$data" "sure=$known/sure.$data.bin" "${options[@]}" & final=$!
if [ -z "$judge" ]; then
  # The judge learns on a package that leaves the validation names out, from benchmark names in either mode.
  node build.ts "$known/weights.bin" "$tmp/fit" "sure=$known/sure.train.bin" "${options[@]}" fit
  say "built for the fit"
  SHARDS=${SHARDS:-20} node train/collect.ts "$tmp/fit" judge "$tmp/judge" "${SCALE:-1}" & fit=$!
fi
wait $final; say "built"
if [ "$mode" = benchmark ]; then
  SHARDS=${SHARDS:-20} node train/collect.ts "$tmp/final" "${DEV:-dev}" "$tmp/dev" & dev=$!
  for set in real blanks more; do SHARDS=4 node train/collect.ts "$tmp/final" $set "$tmp/$set"; done
  wait $dev
fi
if [ -z "$judge" ]; then
  wait $fit; say "searches collected"
  judge=$tmp/fitted.json
  sets=(); [ "$mode" = benchmark ] && sets=("dev=$tmp/dev" "real=$tmp/real" "blanks=$tmp/blanks" "more=$tmp/more")
  python train/judge.py "$tmp/judge" "$judge" "${sets[@]}" | tee "$out/report.txt"
  say "judge fitted"
fi
cp "$judge" "$tmp/final/dist/judge.json"
./bundle.sh "$tmp/final"
rm -rf "$out/dist"; cp -R "$tmp/final/dist" "$out/dist"
[ -n "$KEEP" ] && mkdir -p "$out/sets" && cp "$tmp"/{judge,dev,real,blanks,more}.* "$out/sets/"
[ -n "$FAST" ] && exit 0
[ "$mode" = benchmark ] && { node ../../bench/score.ts "$tmp/final" dev > "$out/score.txt" & }
node ../../bench/outside.ts "$tmp/final" --misses > "$out/outside.txt" &
node ../../bench/blanks.ts "$tmp/final" --misses > "$out/blanks.txt" &
wait
say "scored"
cat "$out/score.txt" 2>/dev/null || true
grep -h '%  (' "$out/outside.txt" "$out/blanks.txt"
