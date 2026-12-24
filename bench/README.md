# Benchmark

9,000 queries per split: exact names, names with a region, alternate names (seen and unseen, Latin and other scripts), typos, invented names that deserve no answer, and coordinates. A forward answer counts within 25 km, a reverse answer within 3 km of the nearest place.

```sh
mkdir -p data/geonames && cd data/geonames
for f in cities500.zip admin1CodesASCII.txt; do curl -fLO https://download.geonames.org/export/dump/$f; done
unzip cities500.zip && cd ../..

node bench/queries.ts data/train train
node bench/queries.ts data/bench dev test
(cd data && shasum -c ../bench/frozen.sha256)

node contenders/floor/build.ts
node bench/score.ts contenders/floor dev
```

`messy.ts` makes any number of synthetic searches (typos, spacing, commas, abbreviations, postcodes) from the training data alone. Train on one seed and check regressions on another.

`outside.ts` scores real searches written to test other geocoders, from [geocoder-tester](https://github.com/geocoders/geocoder-tester) and [Pelias](https://github.com/pelias/acceptance-tests). Neither states a licence, so the files stay out of this repo: put the CSVs in `data/outside/geocoder-tester` and the JSON in `data/outside/pelias`. Half are for tuning. The rest are held back, and `--held` scores them without listing them. `services.ts` asks Photon and Nominatim the held half once, for comparison.

GeoNames updates its files daily, so a later download gives different hashes and a different benchmark. Scores only compare against the same hashes.

Train only on `data/train`. The raw GeoNames file contains the held-out aliases. Tune on `dev`, and run `test` once at the end.

Place data comes from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
