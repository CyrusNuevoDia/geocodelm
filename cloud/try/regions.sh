# What we hold for the regions the owner asked for, by country.
cd data
for f in geonames/cities500.txt; do awk -F'\t' '{n[$9]++; if($4~/[^\x00-\x7F]/)k[$9]++} END{for(c in n)print c,n[c],k[c]}' $f | sort > /tmp/c500; done
awk -F'\t' '{print $9}' geonames-all/populated.tsv 2>/dev/null | sort | uniq -c | awk '{print $2,$1}' | sort > /tmp/all; head -c 300 geonames-all/populated.tsv; echo
awk -F'\t' '{n[$1]++} END{for(c in n)print c,n[c]}' geonames-postcodes/allCountries.txt | sort > /tmp/post
echo "country cities500 with-other-script-names | full list | postcode rows"
for c in CN JP TW HK AU NZ CA MX BR AR CO CL PE VE EC GT CU BO DO DE FR IT ES PL GB NL BE PT SE AT CH CZ HU RO GR; do echo "$c $(rg "^$c " /tmp/c500 | cut -d' ' -f2-) | $(rg "^$c " /tmp/all | cut -d' ' -f2) | $(rg "^$c " /tmp/post | cut -d' ' -f2)"; done
for c in CN JP AU CA MX BR AR; do rg -m2 "^$c\t" geonames-postcodes/allCountries.txt | cut -c1-170; done
