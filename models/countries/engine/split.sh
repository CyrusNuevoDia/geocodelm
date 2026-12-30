#!/bin/sh
# Cuts GeoNames' full list and its postcode file into one file per country, in datasets/packs/engine/source. Run once: sh models/countries/engine/split.sh
set -e
out=datasets/packs/engine/source
tmp=$(mktemp -d)
unzip -p datasets/geonames-all/allCountries.zip allCountries.txt |
  awk -F'\t' -v d="$tmp" '$9 != "" && ($7 == "P" && $8 !~ /^PPL(Q|W|H|CH)$/ || $7 == "A" && $8 ~ /^(ADM[1-5D]|PCL.*|TERR|PRSH)$/ && $8 != "PCLH") { print > (d "/" $9 ".tsv") }'
awk -F'\t' -v d="$tmp" '{ print > (d "/" $1 ".post.tsv") }' datasets/geonames-postcodes/allCountries.txt
rm -rf $out && mkdir -p $out && cp "$tmp"/* $out/
cp datasets/geonames/countryInfo.txt $out/
