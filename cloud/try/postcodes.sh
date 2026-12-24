# Fetches GeoNames' postcode file (CC BY 4.0) to the volume and says what's in it.
set -e
mkdir -p data/geonames-postcodes && cd data/geonames-postcodes
curl -fsS --retry 3 -A 'Mozilla/5.0 (compatible; dataset-download)' -o allCountries.zip https://download.geonames.org/export/zip/allCountries.zip
ls -l allCountries.zip; sha256sum allCountries.zip; unzip -tq allCountries.zip; unzip -o -q allCountries.zip; ls -l
awk -F'\t' '{n[$1]++; if(!(($1,$2) in s)){s[$1,$2]=1; d[$1]++; e[$1]=e[$1]?e[$1]:$2}} END{for(c in n){t+=n[c];u+=d[c];k++} print k" countries, "t" rows, "u" different postcodes"; for(c in n)print d[c],n[c],c,e[c]}' allCountries.txt | sort -k1,1rn | head -46 | paste -sd'|' | sed 's/|/ | /g'
for q in 90210 'SW1A' 10115 75018 30125 'K1A' 100-0001; do printf '%s: ' "$q"; awk -F'\t' -v q="$q" '$2==q{printf "%s %s (%s,%s); ",$1,$3,$10,$11}' allCountries.txt | cut -c1-260; echo; done
