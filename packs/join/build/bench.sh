#!/bin/bash
# packs/join/build/bench.sh <folder that holds a built dist> <package to compare with> : the tuning halves of bench/, asked without a country, paired.
# dev may only be asked of a build whose world package is one of forward/final/bench-*.
node bench/score.ts "$1" dev --against "$2" > /tmp/score.txt 2>&1 & node bench/outside.ts "$1" processes=4 --against "$2" > /tmp/outside.txt 2>&1 & node bench/blanks.ts "$1" --against "$2" > /tmp/blanks.txt 2>&1 & wait
cat /tmp/score.txt /tmp/outside.txt /tmp/blanks.txt
sleep 2 # the cloud's log drops the last lines of a job that ends at once
