# Areas and coordinates

Two things a town search can't do: read a position (`48°51'N 2°21'E`, a map link), and answer with a country or a first-level region in many languages. 250 countries, 3,803 regions, 147.8 KB after brotli (code 6.2, data 141.5).

## Interface

`extras/areas/dist` holds `index.js` and `areas.bin`.

- `parsePoint(text)` gives `{ lat, lng }` or null.
- `isOnlyNumbers(text)` is true for phone numbers, dates, prices and the like, which name nothing. Ask `extras/postcodes` first: "6042 CM" is a Dutch postcode and counts as only numbers here.
- `open()` loads the index. In a Worker, import `areas.bin` as data and call `openAreas(bytes)`.
- `index.find(text, { near, country })` gives the likeliest area or null: `{ kind, name, region, country, lat, lng, bounds, confidence, town }`. `bounds` is `{ south, west, north, east }`, with west above east across the 180th meridian. There's no `timezone`; that has to come from the position.
- `index.candidates(text, options, limit)` gives all of them, best first.
- `meansArea(text, area, town, options)` decides between that area and a town answer. The town needs `name`, `country` and a `confidence` on the scale of `forward/both`.

`try/joined.js` shows the order: point, only numbers, then area against town.

`town` on an area says what the same text means as a town: `usual`, `elsewhere`, `other` (a differently spelled town sounds the same) or `none`.

## How it works

- **Names become sounds.** `src/sound.ts` turns about 30 scripts into 12 Latin letters and drops the vowels of longer names, so one key covers a name in many languages. Chinese characters stay.
- **Words like "Province", "oblast" and "省" are dropped, and words like "north" become one letter.** Both lists are learned from the data in `build/names.ts`, not written by hand.
- **Each area's own name gives a key for free. 30,000 more are stored,** the ones that stand for the most names per byte.
- **Whether the town wins** is marked at build time by comparing with the people of the towns of that name in cities500.
- **Confidence** follows the number of letters in the key. Up to five letters prove little, so those give way to a town that's at least 0.95 sure.
- Middle points and boxes come from the GeoNames points in each area. `Intl.DisplayNames` isn't used when searching: workerd and Chromium have 55 languages, Node 215. The build uses it to favour what the main languages call the countries.

The data is from GeoNames, CC BY 4.0, and needs that credit.

## Rebuild

```
cloud/run cpu=4 memory=16 minutes=10 note=<task> -- 'python3 extras/areas/build/extract.py && python3 extras/areas/build/boxes.py'
cloud/run cpu=8 memory=32 minutes=8 note=<task> -- 'bash extras/areas/try/all.sh extras/areas/dist 30000'
```

The second builds, joins with `forward/both/10mb` and runs the checks on the tuning halves. 24,000 keys made it about 17 KB smaller for 1 to 5 points less on other names, measured on an earlier version.

## Known faults

- **"New York" gives the state, not the city.** The build marks it `other`, because the city is listed as New York City and its other names count for less. Québec and Washington go the same way.
- **It takes searches from towns.** On half of `bench/dev`, the joined package finds 86.9% of towns against 94.6% for towns alone. Part of that is short keys that a town's other names share with an area. Part is that confident wrong areas push the cut-off for invented names from 0.14 to 0.60.
- **More things that aren't places get an answer:** 15.9% of the added set in `bench/blanks.ts`.
- Region names in other languages are found about half the time, because their keys don't fit.
- Two countries with one key can swap: グルジア (Georgia) gives Greece.
- Boxes are estimates. 431 of 3,784 share less than half with Overture's, and some middles of scattered islands are in the sea.
- The test marks right answers wrong: 24 rows of "everyday names" ask for a region (Bavaria, PACA, 北海道) but only accept the country.
