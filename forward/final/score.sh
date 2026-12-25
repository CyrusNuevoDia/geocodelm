#!/bin/bash
# In the cloud, 48 cores: score.sh <name> <package folder> [--against <package folder>]   Everything that's for tuning, into work/scores/<name>/.
# SKIP="large" leaves a set out: release builds hold the names that dev-large asks for, so they never get it.
cd "$(dirname "$0")/../.." || exit 1
name=$1; package=$2; other=$4
out=forward/final/work/scores/$name; rm -rf "$out"; mkdir -p "$out" /tmp/first /tmp/second
# Copies, because the originals may be built again while this runs.
cp -rL "$package/dist" /tmp/first/dist; pair=()
[ -n "$other" ] && { cp -rL "$other/dist" /tmp/second/dist; pair=(--against /tmp/second); }
echo "$name: $package${other:+ against $other}, $(for f in /tmp/first/dist/*; do brotli -q 11 -w 24 -c "$f" | wc -c; done | awk '{ s += $1 } END { print s }') bytes after brotli" | tee "$out/what.txt"
# The large set takes most of the time, so it gets most of the cores.
case " $SKIP " in *" large "*) ;; *) node bench/score.ts /tmp/first dev-large "${pair[@]}" processes=36 > "$out/large.txt" 2>&1 & ;; esac
node bench/outside.ts /tmp/first --misses "${pair[@]}" processes=10 > "$out/outside.txt" 2>&1 &
node bench/blanks.ts /tmp/first --misses "${pair[@]}" > "$out/blanks.txt" 2>&1 &
node packs/judge/score.ts /tmp/first > "$out/addresses.txt" 2>&1 &
wait
forward/final/show.sh "$name"
