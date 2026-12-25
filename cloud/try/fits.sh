#!/bin/bash
# cloud/try/fits.sh   Fits the choice between a sight and a town with networks of several sizes side by side, each kept as data/packs/join-packs/fit-<units>.ts.
D=data/packs/join-packs; top=$PWD; H="heavy=no place:4,dev:3,regions:2"
for u in 16 32 64; do for steps in 2500 8000; do n=$u-$steps; w=$(mktemp -d); mkdir -p $w/$D; ln -sfn $top/$D/sights $w/$D/sights
  sed "s/set_num_threads(16)/set_num_threads(5)/; s/, 2500\$/, $steps/" packs/join/build/fit-sights.py > $w/fit.py
  (cd $w && python3 fit.py units=$u "$H" > /tmp/fit-$n.txt; cp $D/sight-weights.ts $top/$D/fit-$n.ts) & done; done; wait
for f in /tmp/fit-*.txt; do echo "== $f"; tail -n +2 $f; done
