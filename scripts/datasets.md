# Public map downloads

The [v5 reader](https://data.geocodelm.cyrusnewday.com/v5/manifest.json) reads small ranges for addresses, GPS coordinates and towns. The [v1 house archive](https://data.geocodelm.cyrusnewday.com/v1/manifest.json) still works offline. Country files also stay under `v1/`.

Cloudflare serves the files directly from R2 through its cache. You don’t need a Worker, a Cloudflare account or an API key.

## Read houses on demand

From the repository root, install the pinned JavaScript reader once. The commands below use Node 24. They don’t require an SDK build.

```sh
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

Opening the installed reader makes **zero map requests**. These medians include the directory and result pages for a complete lookup with an empty cache. See [the live benchmark](../evals/streets/RESULTS.md#reading-house-data-on-demand) for latency and larger searches.

| Input | First read | Median total | Median GETs |
| --- | --- | ---: | ---: |
| Address with a house number and city | 10 KB of street and house number entries | 22 KB | 2 |
| GPS | 4 KB of tile offsets for a latitude band | 24 KB | 3 |
| Town name | 67 KB of name, alias and typo search offsets | 86 KB | 3 |

For a single result, use a complete address with a comma before the city. If the reader can’t confirm an exact match, it loads the broader v4 street directory. Multiple results and partial inputs can also take this path. A broad prefix can require a further 2.93 MB number index. The reader verifies whole directories by SHA-256 and caches them under `datasets/v2/cache/`.

Reuse one reader to keep decoded pages in memory. Pass `{ reverseOnly: true }` to expose only the GPS method. A query returns an array ordered by rank. Coordinates use latitude followed by longitude.

```js
import { open } from "./evals/streets/on-demand/index.mjs"

const db = await open()
try {
  const [address] = await db.geocode("350 5th Avenue, New York")
  const [house] = await db.reverseGeocode(51.5034937, -0.1276938)
  console.log(address, house, db.stats())
} finally {
  db.close()
}
```

To bound each lookup, use `await open({ maxBytes: 128_000, maxRequests: 3 })`. Either limit works independently. The reader counts map response bodies and GETs, including directory reads. It rejects with `BYTE_LIMIT` or `REQUEST_LIMIT` before sending a request that would exceed the budget. By default it can read more to resolve ambiguous results.

The search runs locally. R2 receives the requested byte ranges, which can reveal which areas you’re looking up. Use offline mode to keep reads on your device. Very broad prefixes can hit the reader’s page limit. See [the comparison](../evals/streets/RESULTS.md#reading-house-data-on-demand).

## Download the house index for offline use

Install the reader as above, then run the following. Allow 2.5 GB of temporary space while the script assembles, verifies and extracts the nine archive parts.

```sh
bash scripts/restore-dataset.sh houses
node evals/streets/on-demand/lookup.mjs --offline "10 Downing Street, London"
```

In JavaScript, use `await open({ offline: true })` and omit `db.stats()`. This opens the 1,170,439,598 bytes of index files under `datasets/v1/houses/` without making network calls. The npm packages still cover place-level geocoding.

To rebuild the v5 delivery files from the offline archive and pinned reader, run the following in order. The address builder uses the tile offsets from the first step. Compare the digests printed for files under `datasets/v5/build/` with the [v5 manifest](https://data.geocodelm.cyrusnewday.com/v5/manifest.json).

```sh
node evals/streets/on-demand/build-tiles.mjs
node evals/streets/on-demand/build-addresses.mjs
node evals/streets/on-demand/build-centres.mjs
node evals/streets/on-demand/build-towns.mjs
```

## Country files for forward search

For the source build of the forward SDK and CLI, install the 250 country and three landmark files, then set the directory before importing forward.

```sh
bash scripts/restore-dataset.sh countries
export GEOCODELM_DATA="$PWD/datasets/v1/countries"
bun run geocodelm geocode 75008 --country=FR --json
```

The [country archive](https://data.geocodelm.cyrusnewday.com/v1/countries/countries.tar) contains 46,680,466 bytes of Brotli data under `br/`. Individual files are also available, for example [FR.bin](https://data.geocodelm.cyrusnewday.com/v1/countries/FR.bin). The [manifest](https://data.geocodelm.cyrusnewday.com/v1/countries/manifest.json) lists their archive paths and checksums. The SDK’s `baseUrl` and Worker R2 binding expect a [complete asset export](../README.md#hosting-assets).

## Data credits

The [download notice](https://data.geocodelm.cyrusnewday.com/v1/NOTICE.txt) covers the derivative address database, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [Photon](https://download1.graphhopper.com/public/), under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The town and country files adapt [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Wikidata and QRank contribute CC0 data. The reader code is MIT licensed.
