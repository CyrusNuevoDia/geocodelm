# Time zone test

Does the package know the IANA time zone of a place or a point? Run it through `cloud/run`, since the rows live on the volume.

```sh
node extras/zones/test/score.ts <module or package>            # tuning half
node extras/zones/test/score.ts <module or package> --misses   # the same, and lists what's wrong
node extras/zones/test/score.ts <module or package> --held     # held half, totals only, once per finished package
```

A package is a folder with `dist/index.js`, a module is a `.js` or `.ts` file. Either exports `open()`, whose result has `reverse(lat, lng)` and `forward(text)` with a `timezone` in their answers, or only `timezone(lat, lng)`, which returns a name or null. It runs in a sandbox that can read its own folder and nothing else, so build whatever it needs into that folder.

**For the builder:** you may read `data/zones/test/tune.jsonl`, never `held.jsonl` or `traps.tsv`. You may use the time zone column of cities500, and of any GeoNames row for which `isReserved(id)` in `rows.ts` is false. The samples come only from the reserved tenth, so that leaves nine tenths of the full list to learn borders from.

## What counts as right

- **Zone right:** the answer has the same offset changes from 1970 to 2037 as the truth. So old names and links count (Asia/Calcutta for Asia/Kolkata), and Vienna for Berlin doesn't. A bare offset such as "+05:30" is wrong.
- **Clock right 2027:** the offset is right on both 1 January and 1 July 2027. This is what users notice.
- **Two answers count in two places.** The tz project lists Xinjiang under both Asia/Urumqi and Asia/Shanghai. Its `zone.tab` gives all of Vietnam Asia/Ho_Chi_Minh, while `zone1970.tab` puts the north in Asia/Bangkok, and GeoNames follows the second. This was decided after scoring the baselines and before any builder had a result.

Offsets come from the tz tables inside Node, and the scorer prints their version (2026e on 24 December 2026).

## The rows

| Kind | Tuning | Held | What it is |
|---|---|---|---|
| even | 2,023 | 1,977 | settlements drawn evenly |
| by population | 1,969 | 2,028 | each country gets rows in proportion to its people, drawn evenly inside it |
| border | 2,005 | 1,995 | at least 3 settlements under other rules within 30 km |
| border, clocks differ | 2,031 | 1,969 | the same, where the neighbours' clock also differs in 2027 |
| traps | 28 | 37 | towns, islands and Antarctic stations with an unusual rule, by coordinates |
| traps by name | 23 | 31 | the traps that are towns, asked of `forward()` |
| sea | 5 | 7 | high seas: the nautical zone (Etc/GMT±N), or no answer |

The first four take their truth from the `timezone` column of GeoNames' full list (5,233,543 settlements with a zone), leaving out everything in cities500, abandoned or historical places, and parts of towns. The traps were written by hand from memory of the published rules, and each row says why.

The halves are split by a hash of the GeoNames id or the trap's name. `traps.tsv` holds both halves, so it's only on the volume. `make.ts` rebuilds the rows, and `frozen.sha256` has their hashes. Scores only compare against the same hashes.

## Is the truth true?

`check.ts` finds each tuning row's country and region from Overture's areas (through `reverse/table/10mb`), then takes the zone from the tz project's `zone.tab` where a country has only one, or from a list of whole regions written from memory. It could check 6,972 of the 8,028 rows:

| Kind | Checked | Same zone | Same clock |
|---|---|---|---|
| even | 1,806 | 1,803 | 1,805 |
| by population | 1,804 | 1,804 | 1,804 |
| border | 1,676 | 1,652 | 1,672 |
| border, clocks differ | 1,686 | 1,674 | 1,674 |

The other rows are mostly in states that two zones share, where the column is likely to be worse. The commonest fault found is Chiapas, where GeoNames gives neighbouring villages either America/Merida or America/Mexico_City.

Of the 64 traps with a GeoNames settlement within 30 km, 60 agree with it. On the other four we kept the published rule. Three of them are in the tuning half: Vincennes, Indiana (GeoNames says America/Chicago), Fernando de Noronha (America/Recife) and Ceuta (Europe/Madrid, the same clock).

## Can it fail?

`prove.ts` runs made-up packages through the real command, on the tuning half. One that knows every answer scores 100 in every cell. One that answers nothing scores 0, except 100 at sea, where no answer is right. Bare offsets score 0, old names 100, and Karachi's zone given for Kolkata's loses exactly those rows. A package that tries to read the rows is stopped.

## To beat

Zone right, then clock right, in percent of the tuning half, on 24 December 2026. `baseline/build.ts` makes all three from the cities500 column.

| | Country's main zone | Nearest town | Nearest town in the same country |
|---|---|---|---|
| even | 91.1 / 94.3 | 98.2 / 99.1 | **99.6 / 99.9** |
| by population | 92.6 / 95.3 | 98.4 / 98.8 | **99.7 / 99.8** |
| border | 85.3 / 92.3 | 86.7 / 91.9 | **96.6 / 99.0** |
| border, clocks differ | 82.0 / 87.6 | 83.9 / 84.4 | **97.0 / 97.3** |
| traps | 7.1 / 14.3 | 71.4 / 78.6 | **71.4 / 78.6** |
| traps by name | | | **87.0 / 91.3** |
| sea | 100 / 100 | 20 / 20 | **100 / 100** |

The last column finds the country with `reverse/table/10mb`, and the place for a name with `forward/both/10mb`. Those two packages have no time zones of their own, so alone they score 0 everywhere but at sea.

## What it can't show

- **Even and by population are nearly used up.** The simple baseline gets 99.6 and 99.7, about as often as the truth itself can be checked. Judge a builder on the two border kinds and the traps.
- **A real improvement near borders tops out around 99%**, because some of GeoNames' own zones are wrong there.
- **It's lopsided.** China and India make up 30% of the even rows and 35% of the rows by population, and Mexico makes up 14% of the border rows. More than half of all rows lie in countries with a single zone, where knowing the country is enough.
- **By population is by country only.** Inside a country a hamlet counts as much as a large town, and every town in cities500 is left out, so it doesn't say how often a user gets the right time.
- **The traps and sea rows are few.** One trap is 3.6 points in the tuning half. The 95% range is wide, and five sea rows prove very little.
- **Not covered:** the zone of a whole country or region, waters near a coast, land far from any settlement apart from the stations, and `candidates()` and `places()`.
- Some places are in more than one kind (15,997 rows drawn, 15,477 different), so don't add the kinds up.
