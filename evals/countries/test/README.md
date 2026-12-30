# Search test for the country packs

```sh
node evals/countries/test/score.ts <module or folder> [--country=XX] [--given] [--held | --misses]
```

This scores the searches of `evals/countries/test/regional` together with 27,358 made here, by country, kind and source, with 95% ranges. `--given` passes the country to the package as `geocode(text, { country })`. Use `--misses` with `--country`, because Modal's log drops lines when the output is long.

**Don't open the `.jsonl` files or `us-written.txt`**: they hold both halves. The format of a row and the rule for the halves are those of `evals/countries/test/regional/README.md`, and `rows.ts` gives all rows together.

| Country | All | Tuning | Held | Different places |
|---|---|---|---|---|
| USA | 3,744 | 1,876 | 1,868 | 3,315 |
| Puerto Rico (country `PR`, not `US`) | 247 | 129 | 118 | 95 |
| Canada | 2,189 | 1,018 | 1,171 | 1,896 |
| Mexico | 2,444 | 1,203 | 1,241 | 2,430 |
| Brazil | 2,389 | 1,203 | 1,186 | 2,371 |
| Germany | 2,419 | 1,199 | 1,220 | 2,394 |
| France | 2,398 | 1,171 | 1,227 | 2,385 |
| Spain | 2,397 | 1,211 | 1,186 | 2,388 |
| United Kingdom | 2,320 | 1,142 | 1,178 | 2,308 |
| Italy | 2,094 | 1,069 | 1,025 | 2,087 |
| China | 2,705 | 1,348 | 1,357 | 2,081 |
| Japan | 2,420 | 1,183 | 1,237 | 2,016 |
| Australia | 2,732 | 1,395 | 1,337 | 2,605 |

With 1,200 searches, the 95% range is about 1.6 points wide from end to end at a score of 98%, and 2.5 points at 95%. A single kind has 100 to 300 searches, so its range is much wider. In the mean over kinds, kinds with fewer than 20 searches in a country count as one.

## What a score can't show

**Generated searches show reading and choosing, not coverage.** Their places come from the postcode file and GeoNames, which the packs hold too. So a high score there means that the pack read the text correctly and picked the right namesake. It doesn't mean that the pack knows the places people really search. [The independent address test](../judge/README.md) is the outside test for that.

- **Clear names only.** A generated place is used only if nothing else of that name is in the region the search gives. In the USA a namesake a tenth its size is allowed. Real life is less tidy.
- **25 km is generous in a large city.** For a neighbourhood, finding the city is often enough.
- **Hand-written searches come from one person** and share cities, so their ranges are too narrow.
- **Streets and house numbers are invented**, with the same few street names. Many of the American ones are also towns or states (Washington Ave, Old Dallas Hwy), as in life.

## The USA (`usa.jsonl`)

"By hand" means that I wrote the search. If its place is a town, the truth was looked up in the postcode file, or in GeoNames for 10 of them. Otherwise it's a point written from memory (381 searches).

| Kind | Rows | Truth |
|---|---|---|
| nickname or short form, by hand | 171 | looked up, or a point for areas such as "Bay Area" |
| borough or neighbourhood, by hand | 156 | nearly all points from memory |
| profile location, by hand | 117 | looked up, or a point for areas |
| misspelt, by hand | 110 | looked up |
| Spanish name, by hand | 52 | looked up |
| Hawaiian name, by hand | 60 | looked up. Points for islands and a few towns |
| Puerto Rico, by hand | 53 | looked up. Parts of San Juan count as San Juan |
| Native American community, by hand | 135 | points from memory, reservations with a rough radius |
| military base or campus, by hand | 28 | points from memory |
| shared name, only the state tells | 240 | postcode file. The name is in six states or more |
| city and state: short, in full, old abbreviation | 540 | postcode file |
| lower case, no commas | 200 | postcode file |
| ZIP alone, with state or country, with its city | 480 | postcode file, the point of that ZIP code |
| street address, with and without ZIP | 380 | postcode file |
| small unincorporated place | 200 | GeoNames' full list. Not in cities500 or the postcode file |
| census place or suburb without a post office | 160 | GeoNames cities500 |
| neighbourhood and city | 200 | GeoNames' full list. The city is guessed from size and distance |
| county | 200 | middle of the county's ZIP codes. The reach holds 90% of them |
| township with its county | 120 | GeoNames' full list |
| state alone | 92 | middle of the state's ZIP codes, with the same reach. No New York, Washington, DC, Alaska or Hawaii |
| Puerto Rico | 184 | postcode file |
| real search from other geocoders' tests | 103 | `datasets/outside` |

Half the towns are drawn from those with 10,000 people or more, and half evenly from the smaller post offices, so scores are lower than real traffic would give.

**The real searches are in the tuning half only.** They come from the tuning half of `datasets/outside`, which people have tuned on already. No held search was used. `evals/forward/outside.ts --held` covers those.

## The other countries (`more-west.jsonl`, `more-east.jsonl`)

They follow the rules, forms and kind names of `evals/countries/test/regional`, on places its rows don't have. `README-americas-europe.md` and `README-asia-pacific.md` there say where the truth comes from. What differs:

- **Canada:** the postcode file ran out of towns, so 600 come from cities500 and 500 small communities from GeoNames' full list. Parts of a city share the point of their postcode.
- **Brazil:** the postcode file has no villages, so 350 come from GeoNames' full list. The other points are estimates within 12 km of the town.
- **United Kingdom:** the Isle of Man, Guernsey and Jersey are left out, because they have ISO codes of their own.
- **Italy:** no kind for left-out accents, because its list hardly has any.
- **China, Japan, Australia:** searches whose answer the second source contradicts are left out (90 of 6,368).

## Checks

- **The scorer can fail.** `standins/perfect.ts` gets 100% and `standins/empty.ts` 0%, on both halves and in every country.
- **Nearest town** (`check.ts`): for 49 of the 27,358 searches made here, the nearest town in cities500 is in another country. The tuning ones I read are at a border or in empty country. This finds a wrong namesake abroad, not a point that's 15 km off.
- **Points from memory:** 236 of the 317 with a reach of 35 km or less have a settlement of the same name within 15 km. I read the 26 that stood out against their nearest town, and all fitted. The other 57, and the larger areas, are unconfirmed.
- **Counties:** 84 of 3,085 were left out, because GeoNames' point or the seat is out of reach of the ZIP codes' middle.

## Baseline, tuning half, country not given

`10 MB combined baseline` as it stood at 15:57, share right with its 95% range:

| | Right | | Right |
|---|---|---|---|
| USA | 62.0 (59.8 to 64.2) | Spain | 45.7 (43.0 to 48.6) |
| Canada | 63.2 (60.2 to 66.1) | United Kingdom | 48.2 (45.4 to 51.1) |
| Mexico | 52.0 (49.2 to 54.8) | Italy | 72.2 (69.5 to 74.8) |
| Brazil | 83.3 (81.1 to 85.3) | China | 24.9 (22.7 to 27.3) |
| Germany | 77.7 (75.3 to 80.0) | Japan | 42.9 (40.1 to 45.7) |
| France | 45.1 (42.3 to 48.0) | Australia | 40.7 (38.2 to 43.3) |

## Making the files again

```sh
mkdir -p datasets/packs/test-us
unzip -p datasets/geonames-all/allCountries.zip | awk -F'\t' '$9=="US" && ($7=="A" || $8=="RESV")' > datasets/packs/test-us/us-areas.tsv
node --max-old-space-size=10000 evals/countries/test/us-make.ts
node --max-old-space-size=12000 evals/countries/test/more-west.ts
node --max-old-space-size=10000 evals/countries/test/more-east.ts   # needs the files that README-asia-pacific.md lists
```

They write to `datasets/packs/test-us`, and the results are copied here. `evals/countries/test/regional` has to be unchanged, because its places are skipped.

The data is from GeoNames (CC BY 4.0) and Overture's divisions (OpenStreetMap contributors, ODbL), so `more-east.jsonl` falls under the ODbL if it's ever published.
