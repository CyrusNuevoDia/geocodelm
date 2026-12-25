#!/bin/sh
# build/all.sh   ->   1mb, 2mb, 5mb and 10mb, from reverse/labels and GeoNames. 10 minutes on 16 cores in the cloud.
#
# The number after `size` is the cost of one bit, found by hand: raise it to make a package smaller.
set -e
cd "$(dirname "$0")/.."
python=python
mkdir -p work
clang -O3 -march=native -shared -fPIC -o work/touch.dylib build/touch.c
clang++ -O3 -std=c++20 build/trace.cpp -o work/trace
clang++ -O3 -std=c++20 -ffp-contract=off build/plan.cpp -o work/planner
clang++ -O3 -std=c++20 build/quicken.cpp -o work/quicken
build/wasm.sh

$python build/raster.py 2
$python build/samples.py
$python build/loose.py
$python build/raster.py 1
for cell in 1 2; do
  work/trace $cell work/raster$cell work/graph${cell}_
  $python build/weights.py $cell
done

size() {
  name=$1 bit=$2 cell=$3
  shift 3
  mkdir -p work/$name
  env "$@" work/planner "$bit" work/$name "$cell" > work/$name/log
  build/package.sh $name work/$name
}
size 1mb 1.02e-8 2 PEOPLE=1 CENTRE=12 ROOT=4 LOOSE=100000 SHORE=90
size 2mb 2.38e-9 2 PEOPLE=1 LOOSE=50000 SHORE=72
size 5mb 1.62e-10 1 PLAIN=1 LOOSE=10000
size 10mb 2.6e-11 1 PLAIN=1 LOOSE=1000
