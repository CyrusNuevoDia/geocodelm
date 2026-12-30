#!/bin/sh
# build/size.sh <folder to make, such as 1mb> <cost of a bit> <raster, 1 or 2> [OPTION=value...]
set -e
cd "$(dirname "$0")/.."
name=$1 bit=$2 cell=$3
shift 3
mkdir -p "work/$name"
env "$@" /tmp/tools/planner "$bit" "work/$name" "$cell" > "work/$name/log" 2> "work/$name/progress"
build/package.sh "$name" "work/$name"
bytes=$(for f in "$name"/dist/*; do b=$(brotli -c -q 11 -w 24 "$f" | wc -c); r=$(wc -c < "$f"); echo $((b < r ? b : r)); done | awk '{ s += $1 } END { print s }')
echo "$name $bit $* | $bytes bytes | $(grep -E 'borders,' "work/$name/log") | $(grep 'KB in all' "work/$name/log" | tr -s ' ') | $(grep -E 'people|land|town_border|headline' "work/$name/log" | tr -s ' ' | tr '\n' ';')"
