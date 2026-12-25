#!/bin/bash
# On the Mac: go.sh <name> [cloud/run option=value...] -- '<command>'   Runs a command on Modal for this folder and keeps its output in work/logs/<name>.log.
cd "$(dirname "$0")/../.." || exit 1
name=$1; shift
mkdir -p forward/final/work/logs
log=forward/final/work/logs/$name.log
# cloud/run starts over when somebody saves a file while the repo is being copied, but not when somebody deletes one.
for try in 1 2 3 4 5; do
  cloud/run note=assemble "$@" > "$log" 2>&1; code=$?
  grep -q _create_all_objects "$log" || exit "$code"
  sleep "$try"
done
exit 1
