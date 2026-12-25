#!/bin/sh
# Cuts GeoNames' full list and its postcode file into one file per country, in data/packs/engine/source. Run once: cloud/run cpu=4 memory=8 -- 'sh packs/engine/split.sh'
set -e
out=data/packs/engine/source
tmp=$(mktemp -d)
unzip -p data/geonames-all/allCountries.zip allCountries.txt |
  awk -F'\t' -v d="$tmp" '$9 != "" && ($7 == "P" && $8 !~ /^PPL(Q|W|H|CH)$/ || $7 == "A" && $8 ~ /^(ADM[1-5D]|PCL.*|TERR|PRSH)$/ && $8 != "PCLH") { print > (d "/" $9 ".tsv") }'
awk -F'\t' -v d="$tmp" '{ print > (d "/" $1 ".post.tsv") }' data/geonames-postcodes/allCountries.txt
rm -rf $out && mkdir -p $out && cp "$tmp"/* $out/
cp data/geonames/countryInfo.txt $out/
