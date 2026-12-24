#!/bin/sh
# ./gpu.sh <job>   Waits for its turn on the shared GPU, then runs one job of at most 15 minutes. Logs go to work/<out>.log.
# Both encoders get equal minutes, not equal steps, and each anneals fully within them.
cd "$(dirname "$0")"
if [ "$2" != locked ]; then exec lockf -k ../../data/gpu.lock "$0" "$1" locked; fi
fit() { # <out> <training minutes> <seconds before it is stopped> <settings>
  perl -e 'alarm shift; exec @ARGV' "$3" ../../contenders/neural/.venv/bin/python -u fit.py out="$1" minutes="$2" steps=100000 coarse=0.3 coarse_from=0.7 $4 > "work/$1.log" 2>&1
}
PRETRAINED="encoder=ettin body_lr=5e-4 body_muon=0.005"
case $1 in
  duel) fit ettin 6.2 449 "$PRETRAINED"; fit letters 6.2 449 "encoder=letters" ;;
  ettin-long) fit ettin-long 13.5 899 "$PRETRAINED" ;;
  letters-long) fit letters-long 13.5 899 "encoder=letters" ;;
  *) echo "no such job: $1"; exit 2 ;;
esac
