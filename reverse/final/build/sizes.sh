#!/bin/bash
# cloud/run cpu=32 memory=128 minutes=15 note=reverse-final -- reverse/final/build/sizes.sh
#
# The four packages, from the graphs and tables that all.sh leaves in work. 1 minute.
set -e
cd "$(dirname "$0")/.."
build/tools.sh
small="PEOPLE=1 EXTRA=0.3 SMALL=1e-5 EXCLAVE=2e-6 THREADS=8"
large="PLAIN=1 EXTRA=0.3 SMALL=1e-5 EXCLAVE=2e-6 THREADS=8"
build/size.sh 1mb 1.10e-8 2 $small DRY=30 NAMED=0.5 CENTRE=12 ROOT=4 LOOSE=100000 SHORE=120 ISLAND=6e-7 & jobs=$!
build/size.sh 2mb 2.82e-9 2 $small DRY=30 LOOSE=50000 SHORE=72 & jobs+=" $!"
build/size.sh 5mb 2.40e-10 1 $large LOOSE=10000 & jobs+=" $!"
build/size.sh 10mb 3.25e-11 1 $large LOOSE=1000 & jobs+=" $!"
for job in $jobs; do wait $job; done
for size in 1mb 2mb; do node build/check.mjs $size work/$size 2; done
for size in 5mb 10mb; do node build/check.mjs $size work/$size 1; done
