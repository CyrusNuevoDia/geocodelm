#!/bin/sh
# build/tools.sh   ->   /tmp/tools, outside work/ because jobs in the cloud share that
set -e
cd "$(dirname "$0")/.."
mkdir -p /tmp/tools work
clang -O3 -march=native -shared -fPIC -o /tmp/tools/touch.so build/touch.c &
clang++ -O3 -std=c++20 build/trace.cpp -o /tmp/tools/trace &
clang++ -O3 -std=c++20 -ffp-contract=off build/plan.cpp -o /tmp/tools/planner &
clang++ -O3 -std=c++20 build/quicken.cpp -o /tmp/tools/quicken &
wait
build/wasm.sh
ls -l /tmp/tools/touch.so /tmp/tools/trace /tmp/tools/planner /tmp/tools/quicken /tmp/tools/map.wasm
