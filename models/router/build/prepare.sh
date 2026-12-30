#!/bin/bash
# Cuts GeoNames' full list into what searches.ts reads: areas, airports and a tenth of the sights.
D=datasets/packs/router
unzip -p datasets/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' -v OFS='\t' -v D=$D '
  $7 == "A" && $8 ~ /^(ADM[1234]|PCL[A-Z]*)$/ { print $8, $9, $11, $12, $13, $14, $2, $3, substr($4, 1, 1500), $15 > (D "/areas.tsv") }
  $8 == "AIRP" { print $9, $11, $12, $5, $6, $2, $3, substr($4, 1, 300) > (D "/airports.tsv") }
  $7 == "S" && $8 ~ /^(HTL|MUS|CH|CTHSE|SCH|UNIV|RSTN|MTRO|THTR|CSTL|MNMT|HSP|PAL|BLDG|MALL|STDM|LIBR|TMPL|MSQE|SHRN|FCL|OBS|TOWR|RUIN|HSTS)$/ && NR % 10 == 0 { print $9, $11, $12, $5, $6, $2, $3, "" > (D "/sights.tsv") }'
wc -l $D/*.tsv
