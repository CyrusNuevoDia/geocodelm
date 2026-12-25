#!/bin/bash
# cloud/run cpu=16 memory=48 minutes=12 note=region-names -- packs/names/run.sh <folder with packs> <folder for the renamed ones> <name for the logs>
# Renames all packs of a folder, then compares every answer with the old packs'.
set -e
log=data/packs/again/names-log/$3
mkdir -p "$log" "$2"
(cd "$1"; sha256sum *.bin) > "$log/from.sha256" # which packs these were, to see whether newer ones have come since
for f in "$2"/*.bin; do [ -e "$1/$(basename "$f")" ] || rm -f "$f"; done # packs that were withdrawn
UV_THREADPOOL_SIZE=16 node packs/names/apply.ts "$1" "$2" > "$log/apply.jsonl"
jq -s '{packs: length, regions: map(.regions) | add, changed: map(.changed) | add, packs_changed: map(select(.changed > 0)) | length, grown: map(.after - .before) | add, over: map(select(.over)) | map({country, before, after}), padded: map(select(.plain) | {country, before, plain, after}), failed: map(select(.failed)), unknown: map(select(.unknown != [] and .unknown != null)) | map([.country, (.unknown | length), .unknown[0:4]] | tostring)}' "$log/apply.jsonl"
echo "largest by the command line: $(ls "$2"/*.bin | xargs -P 16 -I{} sh -c 'echo "$(brotli -q 11 -w 24 -c {} | wc -c) $(basename {})"' | sort -n | tail -3 | tr '\n' ' ')"
ls "$2" | sed -n 's/\.bin$//p' | xargs -P 16 -n 4 node packs/names/prove.ts "$1" "$2" > "$log/prove.jsonl"
jq -s '{packs: length, tuning: map(.tuning) | add, searches: map(.searches) | add, answers: map(.answers) | add, region: map(.region) | add, own_name: map(."own name") | add, own_name_first: map(."own name, first answer to a tuning search") | add, renamed: map(.renamed) | add, old_found: map(."old names found") | add, new_found: map(."new names found") | add, other: map(.other) | add, others: map(select(.other > 0)) | map({country, other, examples})}' "$log/prove.jsonl"
