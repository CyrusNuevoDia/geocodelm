# Time zones

Adds the IANA time zone to an answer from any forward or reverse package. One file of 19.1 KB after brotli, code and data together, serves both directions.

## Use

```ts
import { zoneOfPoint, zoneOfTown } from "extras/zones/dist/index.js" // no open(), no other files

zoneOfTown(answer)                       // a forward answer: { country, region, lat, lng, kind? }
zoneOfPoint(lat, lng, answer)            // the point that was asked, and what reverse() said about it, or null
zoneOfPoint(lat, lng, answer, reverse)   // the same, and near a coast it may ask reverse() again
```

Both always return a name. All 442 names they can give are accepted by `Intl.DateTimeFormat` in Node 26, workerd 1.20261216.1 and Chromium 161.

- **Pass `reverse`.** Without it, a point just off the coast, where `reverse()` answers null, gets the zone of its longitude. With it, up to 24 points around are asked, and land within 12 nautical miles decides.
- **Pass the point to `zoneOfPoint`, not the answer's `lat` and `lng`,** which are the town's centre.
- A country or region (`kind: "country"` or `"region"`) gets the zone where most of its people live: New York for the US, Chicago for Texas.
- An answer without a country gets the zone of its longitude, so send coordinates typed as text through `reverse()` and `zoneOfPoint`.

## How it works

1. **Country.** The tz project's `zone.tab` lists one zone for most countries, and that's the answer. Only 31 countries need more.
2. **Region.** In those, each region has a list of its zones, found by a hash of its name. It holds both GeoNames' and Overture's spelling. Most regions have one zone, and that's the answer.
3. **Anchors.** In a region with several, the nearest of 5,136 anchors decides, among those whose zone the region has. A region name it doesn't know leaves all of the country's anchors to choose from.
4. **At sea** it's `Etc/GMT` by longitude. South of 78.7° S there's no open water, so there it's the nearest Antarctic station.

The anchors come from 4.7 million GeoNames settlements, never from the tenth that the test reserves (`isReserved`). `build/learn.ts` gives strays the zone of their neighbours, starts with an anchor in every small cell, and drops the ones that earn nothing.

Where the tz project and GeoNames disagree, the tz project wins:

- A zone counts in a country only if `zone.tab` lists it there. This gives all of Vietnam Asia/Ho_Chi_Minh, and the whole West Bank Asia/Hebron.
- Asia/Urumqi is left out, because all of China has one legal time. See the faults below.
- The place a zone is named after always has that zone (Vincennes, Noronha).
- A region that `zone.tab` names as a whole has that zone (Magallanes, Ceuta). GeoNames has 118 of 129 settlements in Magallanes under Santiago.
- `zone.tab` calls McMurdo's zone "McMurdo, South Pole" but gives only McMurdo's coordinates. The pole is added by hand in `build/tz.ts`.

## Rebuild

About 3 minutes and 3 cents. The first line is only needed when GeoNames or the reverse package's region names change.

```sh
cloud/run cpu=4 memory=24 minutes=5 -- 'node --max-old-space-size=18000 extras/zones/build/extract.ts reverse/table/10mb'
cloud/run cpu=16 memory=48 minutes=10 -- 'node extras/zones/build/learn.ts data/zones/build/model.json && node extras/zones/build/pack.ts data/zones/build/model.json && node extras/zones/build/check.ts'
cloud/run cpu=4 memory=16 minutes=5 -- 'node extras/zones/build/package.ts reverse/table/10mb forward/both/10mb extras/zones/both && node extras/zones/test/score.ts extras/zones/both'
```

`dist/` and the generated `work/data.ts` live on the volume, not in the repo. The same input gives the same file, but `zone.tab` comes from the container image (2025b today), and Node's own tables (2026e) decide which zones count as the same, so a new image can change the result. `learn.ts <file> hold` learns from nine tenths and scores the rest, which is how the settings were chosen.

## Scores

Measured on 24 December 2026 with `reverse/table/10mb` and `forward/both/10mb` as they were at 15:30, and `dist/index.js` with sha256 720f811e. `zoneOfPoint` was given `reverse`. The held half was scored once, after the last change. Zone right, then clock right in 2027, in percent:

| | Baseline, tuning | Tuning | Held |
|---|---|---|---|
| even | 99.6 / 99.9 | 99.8 / 100 | 99.7 / 99.9 |
| by population | 99.7 / 99.8 | 99.9 / 99.9 | 99.9 / 100 |
| border | 96.6 / 99.0 | 98.3 / 99.6 | 98.5 / 99.4 |
| border, clocks differ | 97.0 / 97.3 | 98.5 / 98.7 | 98.8 / 98.8 |
| traps | 71.4 / 78.6 | 100 / 100 (28 rows) | 94.6 / 97.3 (37 rows) |
| traps by name | 87.0 / 91.3 | 95.7 / 95.7 (23 rows) | 87.1 / 90.3 (31 rows) |
| sea | 100 / 100 | 100 / 100 (5 rows) | 100 / 100 (7 rows) |

A trap by name can also fail because `forward()` finds another place: 1 of 23 and 2 of 31 were missing or over 25 km away. The South Pole, one of the tuning traps, was added by hand, so it proves nothing.

With other reverse packages, on the tuning half and a slightly earlier build, border and border with other clocks: `reverse/table/1mb` 96.7 and 96.3, `reverse/table/5mb` 98.0 and 98.5, `reverse/encoder/5mb` 98.2 and 98.5.

A call takes about 1 µs once `reverse()` has answered, and 3 to 9 µs on the high seas with its 24 looks around. Importing the file takes 8 to 13 ms in Node.

Of the 71 wrong tuning answers from GeoNames rows:

| Kind | Rows |
|---|---|
| Zone lines inside a country, mostly Mexico's northern strip, Indiana and Kentucky | 26 |
| Merida or Mexico City in Chiapas and Tabasco, same clock | 21 |
| The reverse package names the country across the border | 17 |
| Stray zones in GeoNames | 5 |
| We follow the tz project instead (West Bank) | 2 |

**Rows of the test that look wrong to me**, tuning half: La Herradura in Mexico wants America/Indiana/Tell_City. Quanshicun wants Asia/Yakutsk and Pangkao Asia/Yangon, both in China. Sang Il-tong in North Korea wants Asia/Shanghai, and Labuanangin on Sumatra Asia/Pontianak. No published rule puts them there. The rows in Chiapas and Tabasco that want America/Merida contradict `zone.tab`, which gives that zone to Campeche and Yucatán.

## Known faults

- **Chiapas and Tabasco.** GeoNames gives neighbouring villages America/Merida or America/Mexico_City without a pattern. We say Mexico City almost everywhere. Both have the same clock.
- **The country comes from the reverse package.** Close to a border it can be the wrong one, and then so is the zone. With `reverse/table/1mb` this costs 2 points on the border kinds.
- **County lines** in Mexico's northern strip, Indiana and Kentucky are only as good as the nearest anchor, usually within a few kilometres.
- **Xinjiang** gets Asia/Shanghai, the legal time. Many people there live by Xinjiang time, two hours earlier, and GeoNames has 380 of its cities500 towns there under Asia/Urumqi, Ürümqi itself included. This is a choice for the owner: `UNOFFICIAL` in `build/tz.ts` switches it.
- **Havana's clock in 2027** differs between Node 26 and the workerd and Chromium we have. The zone name is right, but the engine's own tables decide what it means.
- **Abkhazia** gets Asia/Tbilisi, as the tz project lists Georgia. GeoNames has Sokhumi under Europe/Moscow.
- **Israeli settlements in the West Bank** get Asia/Hebron, though they keep Jerusalem's time. The two change to summer time on different dates.
- **Big lakes** that `reverse()` calls sea, such as the Caspian, get the zone of their longitude beyond 12 nautical miles.
- **Antarctica** gets the zone of the nearest station, however far away it is.
- A region name it doesn't know can share its hash with a known one, about 1 in 10,000 for a large country. Then only that region's zones are considered. Names in Cyrillic, as in the postcode list, are such names, and asking without a region is worse near borders: 90 instead of 94 percent on the builder's own border rows.
- Bouvet and Heard Island have no zone in the tz project, and get the one of their longitude.
