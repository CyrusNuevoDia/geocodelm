# Cuts the rows build.ts needs out of GeoNames' full list, into data/regions/east/rows.tsv.
# China and Japan have a million villages between them, so only the seats of their areas are kept.
set -e
D=data/regions/east
mkdir -p $D
unzip -p data/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' '
  $9 !~ /^(CN|JP|TW|HK|MO|AU)$/ { next }
  $7 == "A" || ($7 == "P" && ($9 !~ /^(CN|JP)$/ || $8 ~ /^PPL(A|C)/))' > $D/rows.tsv
wc $D/rows.tsv
