#!/bin/sh
# build/tools.sh   ->   /tmp/tools, outside work/ because jobs in the cloud share that
set -e
cd "$(dirname "$0")/.."
mkdir -p /tmp/tools work
clang++ -O3 -std=c++20 -ffp-contract=off build/plan.cpp -o /tmp/tools/planner & planner=$!
clang++ -O3 -std=c++20 build/quicken.cpp -o /tmp/tools/quicken
wait $planner
build/wasm.sh
