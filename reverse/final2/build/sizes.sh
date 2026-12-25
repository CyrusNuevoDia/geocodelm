#!/bin/bash
# cloud/run cpu=32 memory=128 minutes=12 note=reverse-names -- reverse/final2/build/sizes.sh
#
# The four packages, from the graphs and tables that reverse/final/build/all.sh left in reverse/final/work. 3 minutes.
set -e
cd "$(dirname "$0")/.."
build/tools.sh
python build/cities.py
small="PEOPLE=1 EXTRA=0.3 SMALL=1e-5 EXCLAVE=2e-6 THREADS=8"
large="PLAIN=1 EXTRA=0.3 SMALL=1e-5 EXCLAVE=2e-6 THREADS=8"
one="$small DRY=30 NAMED=0.5 CENTRE=12 ROOT=4 LOOSE=100000 SHORE=120 ISLAND=6e-7"
two="$small DRY=30 LOOSE=50000 SHORE=72"
build/size.sh 1mb 1.19e-8 2 $one FAR=50000 & jobs=$!
build/size.sh 2mb 3.00e-9 2 $two & jobs+=" $!"
build/size.sh 5mb 2.47e-10 1 $large LOOSE=10000 MIDDLE=5000 & jobs+=" $!"
build/size.sh 10mb 4.00e-11 1 $large LOOSE=1000 MIDDLE=5000 & jobs+=" $!"
for job in $jobs; do wait $job; done
grep -H "middle wins" work/*/log
for size in 1mb 2mb; do node build/check.mjs $size work/$size 2; done
for size in 5mb 10mb; do node build/check.mjs $size work/$size 1; done
