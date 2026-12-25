#!/bin/sh
# go.sh <name> <gpu or -> <minutes> <command>   ->   runs it through cloud/run from this folder, log in work/logs/<name>.log
# Another engineer's file can vanish while the code is being uploaded, so a start that fails is tried again.
cd "$(dirname "$0")/../.."
log=forward/lab/work/logs/$1.log
[ "$2" = - ] && set -- "$1" "" "$3" "$4"
for try in 1 2 3 4 5 6; do
  cloud/run note=train gpu="$2" cpu=${CPU:-4} memory=${MEMORY:-24} minutes="$3" -- "cd forward/lab; $4" > "$log" 2>&1
  grep -q "Created function work" "$log" && exit
  sleep $((try * 3))
done
