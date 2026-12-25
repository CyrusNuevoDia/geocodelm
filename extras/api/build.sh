#!/bin/bash
# extras/api/build.sh <forward dist> <reverse dist> <out folder>
#
# Joins a forward and a reverse package with everything in extras/ into one package. Put - for a direction to leave it out:
#
#   cloud/run cpu=4 memory=16 -- 'extras/api/build.sh forward/both/10mb/dist reverse/final/2mb/dist extras/api/both/dist'
#   cloud/run cpu=4 memory=16 -- 'extras/api/build.sh forward/both/5mb/dist - extras/api/5mb-forward/dist'
#
# The out folder has to be called dist (or be in one), or the cloud job forgets it. POSTCODES=none, 2mb, 5mb or 10mb picks that file.
# Without it, the size of the forward package does.
set -e
[ $# = 3 ] || { sed -n 2,11p "$0"; exit 2; }
exec node "$(dirname "$0")/build/join.ts" "$@"
