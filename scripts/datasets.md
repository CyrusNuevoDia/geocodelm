# Public map downloads

The [v4 reader](https://data.geocodelm.cyrusnewday.com/v4/manifest.json) loads a directory only when a search needs it. It reuses the street postings under `v2/` and town pages under `v3/`. The [v1 house archive](https://data.geocodelm.cyrusnewday.com/v1/manifest.json) still works offline. Country files also stay under `v1/`.

Cloudflare serves the files directly from R2 through its cache. You don’t need a Worker, a Cloudflare account or an API key.

## Read houses on demand

From the repository root, install the pinned JavaScript reader once. The commands below use Node 24. They don’t require an SDK build.

```sh
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

Opening the installed reader makes **zero map requests**. The first lookup downloads the directory it needs, then reads the result pages. The following sizes cover the first directory request only.

| First lookup | Directory request | What it contains |
| --- | ---: | --- |
| Town name | 108 KB | Offsets for name, alias and typo searches |
| GPS | 114 KB | Spatial boundaries and tile offsets |
| Street address | 541 KB | Street and GPS routing, common number ranges and a group of city names |

The reader verifies each directory’s SHA-256 digest and caches it under `datasets/v2/cache/`. The address directory also supports GPS. A town fallback or broad street prefix can require another directory, including a 2.93 MB number index for broad searches. See [cold and repeated lookup costs](../evals/streets/RESULTS.md#reading-house-data-on-demand).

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

For a strict limit, use `await open({ maxRequests: 3 })`. The limit counts all HTTP GETs for each lookup, including cold directory reads. If the reader needs a fourth request, the lookup rejects with `error.code === "REQUEST_LIMIT"`. The default allows extra reads to preserve the result. For sustained batch work, use the offline index.

The search runs locally. R2 receives the requested byte ranges, which can reveal which areas you’re looking up. Use offline mode to keep reads on your device. Very broad prefixes can hit the reader’s page limit. See [the comparison](../evals/streets/RESULTS.md#reading-house-data-on-demand).

## Download the house index for offline use

Install the reader as above, then run the following. Allow 2.5 GB of temporary space while the script assembles, verifies and extracts the nine archive parts.

```sh
bash scripts/restore-dataset.sh houses
node evals/streets/on-demand/lookup.mjs --offline "10 Downing Street, London"
```

In JavaScript, use `await open({ offline: true })` and omit `db.stats()`. This opens the 1,170,439,598 bytes of index files under `datasets/v1/houses/` without making network calls. The npm packages still cover place-level geocoding.

To rebuild the town pages from this offline download, run `node evals/streets/on-demand/build-towns.mjs`. It fetches the pinned v2 directory, adds the town page offsets and writes both files under `datasets/v3/build/`. Compare the printed hashes with `towns.sha256` and `directories.both.sha256` in the [v3 manifest](https://data.geocodelm.cyrusnewday.com/v3/manifest.json).

To rebuild the v4 files, run `node evals/streets/on-demand/build-tiles.mjs` with the reader and offline archive installed. It uses the pinned v3 street boundaries and town offsets and writes the new directories and tiles under `datasets/v4/build/`. Compare the printed digests with the [v4 manifest](https://data.geocodelm.cyrusnewday.com/v4/manifest.json).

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
