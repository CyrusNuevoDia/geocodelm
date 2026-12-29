# Benchmark

9,000 queries per split: exact names, names with a region, alternate names (seen and unseen, Latin and other scripts), typos, invented names that deserve no answer, and coordinates. A forward answer counts within 25 km, a reverse answer within 3 km of the nearest place.

```sh
mkdir -p data/geonames && cd data/geonames
for f in cities500.zip admin1CodesASCII.txt; do curl -fLO https://download.geonames.org/export/dump/$f; done
unzip cities500.zip && cd ../..

node bench/queries.ts data/train train
node bench/queries.ts data/bench dev test
(cd data && shasum -c ../bench/frozen.sha256)

node bench/score.ts forward/ribbon-2mb dev
node bench/reverse.ts reverse/5mb dev
```

`messy.ts` makes any number of synthetic searches (typos, spacing, commas, abbreviations, postcodes) from the training data alone. Train on one seed and check regressions on another.

## The large sets

Everything above has a version with ten times the rows, because the small sets can't tell two good packages apart. Every scorer prints 95% ranges, and `--against <package>` compares two packages on the same rows: how many only one of them gets right, and the exact two-sided p-value for that split (McNemar).

| Set | Rows | Score it with |
|---|---|---|
| `data/bench/dev-large.jsonl` | 90,000 | `node bench/score.ts <package> dev-large`, about 2 minutes |
| `data/reverse/dev-large.jsonl` | 40,000 | `node bench/reverse.ts <package> dev-large` |
| `data/outside/more.jsonl` | 15,078 more real searches | `node bench/outside.ts <package>` |
| `bench/blanks-more.json` | 597 more non-places, 359 more places | `node bench/blanks.ts <package>` |
| `data/sealed/sealed.jsonl` | 90,000 | the final audit only, once |
| `data/reverse/held-large.jsonl` | 40,000 | the final audit only, once |

Keep the frozen reverse splits in `data/reverse/` and verify them with `bench/reverse.sha256` and `bench/large.sha256`. To regenerate the forward sets and check the hashes (`data/outside/SOURCES` has the two commits to fetch into `data/outside/full/geocoder-tester` and `data/outside/full/pelias`):

```sh
mkdir -p data/geonames-all && cd data/geonames-all
curl -fLO https://download.geonames.org/export/dump/allCountries.zip
unzip -p allCountries.zip allCountries.txt | awk -F'\t' '$7 == "P"' > populated.tsv && cd ../..

node --max-old-space-size=18000 bench/queries.ts data/bench dev-large
node --max-old-space-size=18000 bench/queries.ts data/sealed sealed
node --max-old-space-size=12000 bench/more.ts
sha256sum -c bench/large.sha256
```

`dev-large` comes from the same held-out names as `dev`, with a new seed. Half its rows are drawn by population, and a draw of 5,000 reaches smaller places than a draw of 500, so those rows carry a weight that undoes the difference. Without the weights the two sizes would measure different things. The confidence cut-off for the large sets comes from the 10,000 invented names in `dev-large`, and for the small ones from the 1,000 in `dev`.

## Real searches

`outside.ts` scores searches written to test other geocoders, from [geocoder-tester](https://github.com/geocoders/geocoder-tester) and [Pelias](https://github.com/pelias/acceptance-tests). The files stay out of this repo, in `data/outside`: geocoder-tester is MIT but some of its data is under ODbL, and Pelias states no licence for its tests. Half are for tuning. The rest are held back, and `--held` scores them without listing them.

The first 953 are reported on a line of their own, so older results still compare. `more.ts` picked the other 15,078 by a rule fixed before any package was scored on them. In short: the search has to name a town, village or region, and the answer comes from the test's own coordinates, or else from the full GeoNames list (5.2 million settlements, not just the ones our packages hold). Towns that aren't in that list, or that share their name with one of similar size, are left out: 78 searches. Another 6,017 name no town (mostly a street alone, or a bare museum or airport name), and 411 have no answer we can place.

**These searches are lopsided.** 8,873 of the 15,912 forward ones are in France, because most of geocoder-tester is, and 5,129 are airports. The towns are almost all in the United States, Germany and Poland. So the headline is the mean over eight kinds, and each kind counts the same however many rows it has:

| Kind | Rows | Mostly from |
|---|---|---|
| city | 658 | United States, Germany |
| city, German name | 60 | Poland |
| typed by hand | 155 | United States, France |
| street search to city | 300 | France, Italy, Germany |
| French address | 4,738 | France |
| French address, misspelt | 294 | the Paris region |
| sight or station | 1,451 | Japan, France, Germany |
| airport | 5,129 | 206 countries |

Three kinds are printed but stay out of the headline: addresses with a postcode and no town (3,116), regions (11) and reverse searches (119).

Know this before quoting a number from here:

- Two of the eight kinds are French and half of a third is, so the headline still leans on France.
- "Sudbury Airport" means Ontario, but nothing in the text says so. Many airports have a namesake like that, and a service with a list of airports has an advantage there.
- The rule is mechanical, so a few bare museum names got in because one of their words is also a village nearby ("Galleria Estense").
- The same French street often appears once with its town and once with its postcode, and the hash can put those in different halves. Judged by its first 18 letters, that's at most 1,253 of 5,425 addresses, so the halves aren't fully independent for a package that memorises addresses.

`services.ts` asks Photon and Nominatim the held half once, for comparison. With `--more` it asks 1,000 of the new held searches, spread evenly over the kinds. So compare a package with a service on the rows both were asked: `node bench/outside.ts <package> --held --against data/outside/services/photon`.

## Blanks

`blanks.ts` scores text that names no place, and real places that look like it. Both files were written by hand. The second one stops at 597 and 359, well short of ten times the first, because further entries were turning into near copies. Text that is the name of a settlement with a known population, or of five or more settlements, was dropped.

## Data

GeoNames updates its files daily, so a later download gives different hashes and a different benchmark. Scores only compare against the same hashes.

Train only on `data/train`. The raw GeoNames file contains the held-out aliases. Tune on `dev`, and run `test` once at the end.

Place data comes from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

See [runtime benchmarks](runtime/README.md) for startup, memory and cross-build comparisons.
