#!/bin/sh
# show.sh <name prefix>...   ->   scores of finished runs, from their logs: by population | evenly
cd "$(dirname "$0")/work/logs"
for prefix in "$@"; do for f in "$prefix"*.log; do
  [ -f "$f" ] && awk -v n="${f%.log}" '/^ *mean /{if(seen++)exit; m=$2" read "$4" found "$6} seen&&/^ *(latin|other|typo) /{gsub(/  +/," "); split($0,a,"evenly:"); split(a[1],x," "); split(a[2],y," "); s=s"  "$1" found "x[5]"|"y[2]" read "x[7]"|"y[4]} END{if(seen)print n, "kept", m, s}' "$f"
done; done
