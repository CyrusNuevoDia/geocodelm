#!/bin/bash
# cloud/run cpu=8 memory=8 minutes=8 note=english -- 'bash packs/rules/english/extract.sh'
# Cuts the six countries out of GeoNames' lists: data/packs/english/{places,postcodes}-<ISO code>.tsv. Places are the classes A, P and L, islands and peninsulas, and airports with an IATA code.
out=data/packs/english; mkdir -p $out
unzip -p data/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' -v o=$out '($9 ~ /^(US|CA|AU|NZ|GB|IE)$/) && ($7 == "A" || $7 == "P" || $7 == "L" || $8 ~ /^(ISL|ISLS|PEN)$/ || ($8 ~ /^AIR[PB]$/ && ("," $4 ",") ~ /,[A-Z][A-Z][A-Z],/)) { print > (o "/places-" $9 ".tsv") }' &
awk -F'\t' -v o=$out '$1 ~ /^(US|CA|AU|NZ|GB|IE)$/ { print > (o "/postcodes-" $1 ".tsv") }' data/geonames-postcodes/allCountries.txt &
wait
wc -l $out/*.tsv
for c in US CA AU NZ GB IE; do echo "$c $(cut -f8 $out/places-$c.tsv | grep -c "^AIR")"; grep -P "\tAIR[PB]\t" $out/places-$c.tsv | awk "NR%97==5" | cut -f2,4,8,11 | head -6; done
