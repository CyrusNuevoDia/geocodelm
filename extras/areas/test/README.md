# Test for countries, regions and typed coordinates

7,237 searches: areas asked for by name, coordinates typed as text, and numbers that aren't coordinates. A hash of the search splits them into a tuning half (3,681) and a held half (3,556).

```sh
node extras/areas/test/score.ts <module or package> [--misses | --held]
```

It takes a module that exports `open()`, or a folder with `dist/index.js` or `index.ts`. `--misses` lists what went wrong in the tuning half. `--held` prints totals only. Run it through `cloud/run`, because the rows are on the volume, in `data/areas-test`.

If you're building what this scores, read `tuning.jsonl` and this file. Don't read `everyday.json`, `rows.ts` or `held.jsonl`: half of what's written out there is held.

## What counts as right

An answer without a `kind` is taken for a town, and any answer counts, whatever its `confidence`. Return `null` to give none. `bench/score.ts` is different: it drops answers under a cut-off it sets on made-up names.

| Asked for | Right when |
|---|---|
| Country | `kind` is `"country"` and the code matches. For dependent territories such as Puerto Rico, `"region"` is fine too. |
| Region | `kind` is `"region"`, the country matches, and `name` is any name GeoNames has for that region, in any language |
| Town | `kind` is `"town"`, within 25 km |
| Coordinates | `kind` is `"point"`, within 50 m of what's typed |
| Phone numbers, dates, prices, versions and the like | `null` |
| Postcodes | anything but a point |

**Names that several things share.** These rules were written at 14:43 on 2026-12-24, and the first package was scored at 14:48:

- A country that carries the name is always fair.
- A region or a town is fair if it has at least a tenth of the people of the biggest such country, and a twentieth of the biggest region or town.
- A town also needs 50,000 people, or has to lie in one of the areas that carry the name.
- With `country` given, only what lies there counts. With `near`, only the country around that point does.
- "Mexico" is the country only. The rules alone would have let the State of México through.

| Search | Fair answers |
|---|---|
| New York | the state, the city |
| Luxembourg | the country, its district, the city |
| Québec | the province, the city |
| Georgia | the country, the US state |
| Mexico | the country |
| Singapore | the country, the city |
| Granada | the towns in Spain, Nicaragua and Colombia, the Nicaraguan department, and Grenada, which is called Granada in Spanish |

Names with a fair town are a kind of their own ("town or area, either is fair"), so a package that only knows towns gets nothing for the other area kinds.

**Middle and extent** are on a line of their own and never decide whether an answer is right. The truth is the box around the area's outline in Overture. `bounds` can be `{ south, west, north, east }` or `[west, south, east, north]`, with west above east when it crosses the 180th meridian. The interface doesn't fix a format, so these two are this test's choice.

## Baselines, tuning half

No package has been scored on the held half.

Today is `forward/both/10mb` (the build of 13:52). Simple is `simple.ts`: GeoNames' English names and three-letter codes, "a, b" read as a position, and today's package for the rest.

| Kind | Rows | Today | Simple |
|---|---|---|---|
| Pelias, countries and regions | 20 | 0 | 80.0 |
| Everyday names and abbreviations | 79 | 0 | 3.8 |
| Town or area, either is fair | 300 | 89.3 | 96.3 |
| Country, English name | 106 | 0 | 100 |
| Country, three-letter code | 65 | 0 | 100 |
| Country, other names in Latin letters | 243 | 0 | 0 |
| Country, other scripts | 233 | 0 | 0 |
| Region, main name, evenly | 157 | 0 | 100 |
| Region, main name, by population | 167 | 0 | 97.0 |
| Region, other names in Latin letters | 326 | 0 | 0 |
| Region, other scripts | 329 | 0 | 0 |
| Region with its country | 187 | 0 | 0 |
| Shared name with a country given | 94 | 0 | 64.9 |
| Shared name with a position given | 89 | 0 | 62.9 |
| Towns stay towns | 212 | 100 | 100 |
| Town with its region or country | 153 | 100 | 100 |
| Coordinates, plain decimal | 175 | 0 | 39.4 |
| Coordinates, all other notations | 421 | 0 | 0 |
| Numbers that name nothing | 246 | 0 | 0 |
| Postcodes, not read as a point | 79 | 100 | 100 |

Most zeros under "Today" follow from the interface: the package has no `kind`, so it can't say "region". "Region, main name" at 100 is also cheap, because the simple baseline reads the same table the rows came from. The kinds worth watching are the other names, the shared names and the numbers. On the two kinds with a hint, 64.9 and 62.9 are the floor, because the simple baseline ignores `country` and `near`.

## Where the truth comes from

- **Areas:** GeoNames' country and first-level region rows. Main names are from its two small tables, other names from the full dump. Codes, machine romanisations in small letters, and names with digits are left out.
- **Everyday names:** 143 written by hand, such as USA, NRW and "EE. UU.", each with its answer written beside it. Some, such as BaWü and DRC, aren't in GeoNames at all.
- **Pelias:** 36 searches with the area each expects. The ten files in `data/outside/pelias` have only 2 that count, so the rest are from the full suite in `data/outside/full/pelias`. Left out: half-typed text, searches that lean on a map view, 6 whose area GeoNames doesn't have once under that name, and fallbacks such as "seattle, canada", which expects Canada.
- **Coordinates:** 36 notations, 32 positions each, all near towns and spread evenly over the four quarters of the globe. The truth is the rounded number that was written out.

## Checks

`make.sh` rebuilds everything and runs these. Two builds gave identical rows, and `frozen.sha256` has their hashes. Check it after a rebuild, because the split and the town list come from `bench/`.

- **The test can fail.** The truth itself scores 100 on every kind, in both halves. An empty answerer scores 0, and 100 on numbers and postcodes, where nothing is right. One that reads a point into everything scores 0 on those two. The perfect answers relabelled as towns score 0 on every kind that needs an area or a point.
- **673 country names** agree with the names built into Node (CLDR), and none disagree. CLDR doesn't have the other 835.
- **1,152 coordinates**, all of them, give the same position in a second reader, written apart from the first in Python.
- **1,438 of 1,691 regions** carry Overture's name for the same outline. Nobody looked at the other 253, or at the 84 regions without a single outline.
- **1,924 of 1,936 areas** have GeoNames' middle inside Overture's box.

## What it can't show

- **Real use.** Apart from the 36 Pelias rows and the 143 by hand, the names come from the file a builder reads too. A high score means the names were loaded and clashes were settled, not that people's own spellings work. There are no typos.
- **All names equally.** Asia has 32% of the region rows, Africa 27%, Europe 17% and Oceania 2%. No country has more than 4%. 75% of the rows about areas are in Latin letters. The other names are drawn evenly from a list without language tags, so Cornish counts as much as Spanish. The "evenly" rows count a district of 5,000 people as much as a Chinese province.
- **Clean names.** GeoNames' other names include some that are odd or wrong. It lists "USA" for South Africa, for example. Expect a ceiling a little under 100 on those kinds.
- **Small differences.** With 20 Pelias rows in a half, 80% has a range of 58 to 92. The range counts each area once, however many of its names are asked. For coordinates, rows in one notation tend to fail together, so read `--misses`, which counts by notation.
- **Unseen notations.** Both halves use the same 36. A notation that isn't here isn't tested, such as "O" for east or west, coordinates inside a sentence, or positions at sea.
- **Bare pairs of whole numbers** such as "10, 20", and prices such as "12,50" without a currency, are left out, because they could be either.
- **The place name of a point**, its time zone, `candidates`, `places` and `reverse` aren't scored.

GeoNames is licensed under CC BY 4.0. Pelias states no licence, so its searches stay in `data/`, outside the repo.
