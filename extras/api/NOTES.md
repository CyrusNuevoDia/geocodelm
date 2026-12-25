# The public package

`build.sh` joins a forward and a reverse package with the parts in `extras/` into one folder. That folder works in Node, browsers and Workers without setup.

```ts
import { geocode, candidates, places, reverseGeocode } from "geocodelm"

await geocode(text, { near, country })            // Place | null
await candidates(text, { near, country, limit })  // Place[], best first. The first is what geocode gives. limit is 5
await places(text, { near, country })             // (Place & { start, end, text })[], in order
await reverseGeocode(lat, lng)                    // Place | null, null at sea

type Place = {
  kind: "town" | "region" | "country" | "postcode" | "point"
  name: string
  region: string | null
  country: string | null   // null only for a typed position over 100 km from any town
  lat: number              // 4 decimals
  lng: number
  confidence: number       // 2 decimals
  timezone: string
  bounds?: { south: number; west: number; north: number; east: number }   // regions and countries
}
```

These are the owner's names from PLAN.md (14:46 and 15:30), not the `open()`, `forward()` and `reverse()` of the task. `open()` is still exported from the built `index.js` because the scorers call it, but it isn't in the types. **`country` can be null, and `page/index.html` shows it as `string`.**

Wrong input rejects with a TypeError or RangeError that says what was expected. Text that names nothing gives null, or a guess with a confidence near 0.

## Build

```sh
cloud/run cpu=4 memory=16 -- 'extras/api/build.sh forward/both/10mb/dist reverse/final/2mb/dist extras/api/both/dist'
cloud/run cpu=4 memory=16 -- 'extras/api/build.sh forward/both/5mb/dist - extras/api/5mb-forward/dist'   # one direction only
cloud/run cpu=4 memory=16 -- 'extras/api/build.sh - reverse/final/5mb/dist extras/api/5mb-reverse/dist'
```

The out folder has to be called `dist`, or the volume doesn't keep it. A package of one direction exports only that direction's functions. It also joins `forward/table`, `forward/encoder`, `reverse/table` and `reverse/encoder`.

What the extras add, in KB after brotli. **The 1, 2 and 5 MB forward packages fill their size already, so joined they're over it.**

| | Alone | Joined | Added | Postcodes file |
|---|---|---|---|---|
| Forward 1 MB | 997 | 1,219 | 222 | none |
| Forward 2 MB | 1,996 | 2,299 | 304 | `2mb` |
| Forward 5 MB | 4,997 | 5,469 | 472 | `5mb` |
| Forward 10 MB | 6,503 | 7,279 | 776 | `10mb` |
| Reverse 1, 2, 5, 10 MB | 996, 1,996, 4,961, 9,969 | 1,016, 2,016, 4,981, 9,989 | 20 | |

Of the 222 KB, areas are 142, `text.js` 40, `zones.js` 19 and the rest code. `POSTCODES=none`, `2mb`, `5mb` or `10mb` picks another file.

## What loads when

- `index.js` is 0.6 KB. The first `geocode` loads the forward package and the areas. The first text with a digit adds the postcodes, and `candidates`, `places`, `near` or `country` add the index of names. Only `reverseGeocode` loads the reverse files.
- Calls made at the same time share a load, and a failed load is tried again by the next call. `test/engines.sh` checks both.
- `package.json` sends Workers to `worker.js`, where the files are modules. All data ends in `.bin`, since Wrangler would turn `.txt` into a string.

## How it decides

1. **A position typed as text** is read first and named after the closest town within 100 km. It doesn't load the reverse data.
2. **A postcode** beats the town, and the town only chooses between its readings. Over the four sizes there were 3,436 tuning answers where the two lay over 60 km apart and one was right, and 3,404 times it was the postcode. A model given both confidences never chose otherwise.
3. **Only numbers** (phone numbers, dates) give null.
4. **Area or town** is a small fitted model (`src/choose.ts`, `src/weights.ts`). It sees both confidences, how alike the names are to the text, the marks of `extras/areas` and the clue. The area has to be 10 times likelier than the town. An area's confidence is the model's chance for it. A town keeps its own.

`fit.sh` learns the weights again, from 20,565 tuning searches asked of all four sizes of `forward/both`. Its table shows what other factors than 10 do. I chose 10 after seeing such a table: the smallest factor within half a point of the best mean over areas, benchmark towns, real searches and shared names.

```
Out of fold, all packages, mean over kinds, right and above the cut-off for 5% of invented names
 times likelier   mean              areas    benchmark towns      real searches  places like words        not a place       shared names
     town alone  76.07               18.4               88.5               71.7               95.0               87.1               95.7
              1  88.15               88.8               85.7               79.1               94.5               86.3               94.5
              2  88.30               87.9               86.6               79.5               94.6               86.6               94.6
              3  88.33               87.4               87.0               79.5               94.7               86.7               94.7
              5  88.35               86.9               87.3               79.6               94.8               86.7               94.9
              8  88.31               86.2               87.5               79.6               94.8               86.6               95.2
             10  88.27               85.8               87.6               79.6               94.8               86.6               95.2
             12  88.24               85.4               87.7               79.6               94.8               86.6               95.2
             20  88.01               83.7               87.9               79.6               94.9               86.5               95.4
             50  87.41               79.5               88.0               79.6               95.1               86.6               95.6
```

## Scores

`forward/both/10mb` (index.js f0599656) and `reverse/final/2mb` (4554a43c), joined at 16:29, tuning halves. The weights learned from these rows, except where it says out of fold. The held halves weren't scored.

| | Alone | Joined |
|---|---|---|
| Real searches, all 7,933 (`bench/outside.ts`) | 73.1% | **86.5%** |
| The same, mean over kinds without postcode-only ones | 88.2% | 89.1% |
| Benchmark, forwardMean on dev | **94.9** | 94.3 |
| Non-places answered, both sets (527) | **62** | 68 |
| Real places among them found (271) | 260 | 260 |
| Countries, English / other Latin / other scripts | 0 | 98.1 / 83.5 / 81.5% |
| Regions, main name by population / other Latin / other scripts | 0 | 92.8 / 54.3 / 45.0% |
| Coordinates, numbers | not asked | 100% |
| Places in a text: precision / recall / texts without a place that got an answer (`extras/text/test`) | | 99.0 / 97.0 / 7.1% |
| Shared names, near one that's smaller: first answer / in the first five | | 90.7 / 100% |
| Time zones, border rows: zone right (`extras/zones/test`) | | 97.7%, and 98.0% where the clocks differ |

**The benchmark drops by 0.6 points (95% range 0.4 to 0.8),** because areas take some searches from towns and the higher cut-off drops some more.

**Row by row on real searches: 1,081 won, 16 lost.** Nearly all wins are French addresses with a postcode. With the cut-off for invented names, which rises from 0.16 to 0.27, another 30 right answers are too unsure to count.

What was lost (`node extras/api/test/compare.ts <joined> <forward>` lists it):

- **"Rue" is a village in Switzerland.** "1121 Rue des Vannes Urzy" and three like it go there, because 1121 passes for a Swiss code. "8 Mai 1945" is read as the code of Martigny twice.
- **Other postcodes, 2:** "Bahnhofstraße 7777 Düsseldorf" gives Luxembourg.
- **Areas that sound like a longer text, 6 sights and stations:** "Château d'Iwakuni Iwakuni" gives Equatorial Guinea.
- **"Washington" and "Ontario"** give the state and the province. The tests want towns, though either is fair.
- **Non-places: 12 newly answered, 6 no longer.** "none of your business" gives Azerbaijan, "Country/Region" North Korea, "0000000000" Dubai.

## Cost

| | Forward alone | Joined |
|---|---|---|
| First answer in Node, median of 9 | 729 ms | 866 ms |
| Median and 95th percentile search, from different runs and machines | 7.1 and 15 ms | 10.2 and 18.5 ms |

Memory a Worker holds, in MB, out of 128 (`test/worker.ts`):

| After | Forward 5 MB | Forward 10 MB | 10 MB with reverse 2 MB |
|---|---|---|---|
| A name | 66 | 74 | 76 |
| A postcode | 72 | 80 | 82 |
| A country given, places in a text | 87 | 97 | 99 |
| `reverseGeocode` as well | | | **145** |

`reverse/final/2mb` was rebuilt after the join at 16:29, so join again before quoting anything about reverse.

**One Worker can't use everything in both directions.** Put them in two Workers.

`test/engines.sh` makes 37 calls and gets the same answers in Node 26, workerd 1.20261216.1 and Chromium 161. `test/odd.ts` made 6,148 calls with odd text and nothing threw. The slowest took 1.3 s, for one word of 5,000 letters.

## Ten calls and their answers

```ts
await geocode("San Fransisco CA")
// {"kind":"town","name":"San Francisco","region":"California","country":"US","lat":37.7765,"lng":-122.4207,"confidence":1,"timezone":"America/Los_Angeles"}

await geocode("New York")
// {"kind":"town","name":"New York City","region":"New York","country":"US","lat":40.7098,"lng":-74.0149,"confidence":1,"timezone":"America/New_York"}

await geocode("Bayern")
// {"kind":"region","name":"Bavaria","region":"Bavaria","country":"DE","lat":48.955,"lng":11.514,"confidence":0.21,"timezone":"Europe/Berlin","bounds":{"south":47.162,"west":8.691,"north":50.556,"east":14.034}}

await geocode("28 rue d'Aubervilliers 75018")
// {"kind":"postcode","name":"Paris","region":"Île-de-France","country":"FR","lat":48.87,"lng":2.332,"confidence":1,"timezone":"Europe/Paris"}

await geocode("48°51'24\"N 2°21'8\"E")
// {"kind":"point","name":"Paris 03 Temple","region":"Île-de-France","country":"FR","lat":48.8567,"lng":2.3522,"confidence":1,"timezone":"Europe/Paris"}

await geocode("London", { country: "CA" })
// {"kind":"town","name":"London","region":"Ontario","country":"CA","lat":42.984,"lng":-81.2439,"confidence":1,"timezone":"America/Toronto"}

await geocode("asdfgh qwerty")
// {"kind":"town","name":"Perdasdefogu","region":"Sardinia","country":"IT","lat":39.6771,"lng":9.4373,"confidence":0,"timezone":"Europe/Rome"}

await candidates("Columbia", { near: { lat: 38.6, lng: -92.6 }, limit: 3 })
// {"kind":"town","name":"Columbia","region":"Missouri","country":"US","lat":38.952,"lng":-92.3401,"confidence":1,"timezone":"America/Chicago"}
// {"kind":"town","name":"Columbia","region":"Illinois","country":"US","lat":38.4467,"lng":-90.2087,"confidence":0,"timezone":"America/Chicago"}
// {"kind":"town","name":"Columbia","region":"Tennessee","country":"US","lat":35.6122,"lng":-87.0447,"confidence":0,"timezone":"America/Chicago"}

await places("We moved from Paris, Texas to Osaka in Japan.")
// {"start":14,"end":26,"text":"Paris, Texas","kind":"town","name":"Paris","region":"Texas","country":"US","lat":33.6566,"lng":-95.5481,"confidence":1,"timezone":"America/Chicago"}
// {"start":30,"end":35,"text":"Osaka","kind":"town","name":"Osaka","region":"Osaka","country":"JP","lat":34.6893,"lng":135.4944,"confidence":0.98,"timezone":"Asia/Tokyo"}
// {"start":39,"end":44,"text":"Japan","kind":"country","name":"Japan","region":null,"country":"JP","lat":35.859,"lng":139.922,"confidence":0.95,"timezone":"Asia/Tokyo","bounds":{"south":24.856,"west":122.607,"north":45.683,"east":148.693}}

await reverseGeocode(35.6595, 139.7005)
// {"kind":"town","name":"Shibuya","region":"Tokyo","country":"JP","lat":35.6595,"lng":139.704,"confidence":0.98,"timezone":"Asia/Tokyo"}
```

## Known faults and open work

- **Confidence of areas by another name is low.** "Bayern" is right at 0.21, under the cut-off, because `extras/areas` rates short keys at 0.1.
- **The reverse package's confidence** is passed on as it is, and was 0.98 or 0.99 in every answer I looked at.
- **With `forward/encoder/5mb`, "New York" gives the state.** The weights were learned on `forward/both`. For the other forward packages I only made the ten calls above.
- "asdfgh qwerty" is a guess at 0. Callers should drop answers under about 0.3.
- A small confidence rounds to 0 in `candidates` when one namesake is far likelier.
- Not tried: Wrangler, Vite, webpack, Bun, and a type checker on `index.d.ts`. Vite may need `optimizeDeps.exclude: ["geocodelm"]`.
- `extras/regions` isn't joined, because country packs replace it. **The place for the packs** is `towns` in `src/forward.ts`: anything with `forward(text)` that gives a town and a confidence. Refit after that.
- `places` doesn't look for postcodes or coordinates in a longer text.
- `CREDITS.md` in the package names GeoNames (CC BY 4.0) and Overture (ODbL). I wrote it from the parts' notes, so check it before a release.
