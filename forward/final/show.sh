#!/bin/bash
# show.sh <name>...   The lines of work/scores/<name> that decide.
cd "$(dirname "$0")/work/scores" || exit 1
for name in "$@"; do
  cat "$name/what.txt"
  grep -hE '"(forwardMean|fakesAnswered|kilobytes)"|first minus second|rror' "$name/large.txt" 2>/dev/null | sed 's/^ */  /'
  grep -hE 'all forward|mean over|first minus second|│ all|rror' "$name/outside.txt"
  grep -hE '^  all |│ (not a|real)|cut-off|rror' "$name/blanks.txt"
  grep -hE 'mean over|rror' "$name/addresses.txt"
done
