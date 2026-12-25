#!/bin/sh
# wave.sh <gpu> <minutes> <seeds> <common options> < lines of "name options..."   ->   every line with every seed, all at once
gpu=$1 minutes=$2 seeds=$3 common=$4
cd "$(dirname "$0")"
while read -r name options; do
  [ -z "$name" ] && continue
  for seed in $seeds; do
    ./go.sh "$name$seed" "$gpu" "$minutes" "python -u train.py out=$name$seed seed=$seed $common $options" &
    sleep 0.4
  done
done
wait
./record.sh
