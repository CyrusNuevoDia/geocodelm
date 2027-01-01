# Public map downloads

The [v2 reader](https://data.geocodelm.cyrusnewday.com/v2/manifest.json) looks up streets over HTTPS. Its street index and startup files live under `v2/`. It reads coordinates from the [v1 house archive](https://data.geocodelm.cyrusnewday.com/v1/manifest.json), so the same offline download still works. Country files also stay under `v1/`.

Cloudflare serves the files directly from R2 through its cache. You don’t need a Worker, a Cloudflare account or an API key.

## Read houses on demand

From the repository root, install the pinned JavaScript reader once. The commands below use Node 24. They don’t require an SDK build.

```sh
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

Opening the reader takes one GET for a **3.68 MB** directory, or **2.94 MB** for GPS alone. The reader checks the SHA-256 digest and keeps a copy under `datasets/v2/cache/`. Street names, house numbers and references to coordinates are grouped together, so a typical lookup reads one street block and one coordinate page.

Ambiguous addresses and town searches can trigger a separate **9.98 MB** dictionary download. A broad street prefix can load a **2.93 MB** index organized by house number. Both are cached on disk after the first use. The other pages stay in memory for the lifetime of the reader.

For multiple queries, reuse one instance. Pass `{ reverseOnly: true }` to `open` for the smaller GPS directory. A query returns an array ordered by rank. Coordinates use latitude followed by longitude.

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

For a strict limit, use `await open({ maxRequests: 3 })`. The limit counts HTTP GETs for each lookup after opening, including any extra dictionary download. If the reader needs a fourth request, the lookup rejects with `error.code === "REQUEST_LIMIT"`. The default allows extra reads to preserve the result. For sustained batch work, use the offline index.

The search runs locally. R2 receives the requested byte ranges, which can reveal which areas you’re looking up. Use offline mode to keep reads on your device. Very broad prefixes can hit the reader’s page limit. See [the comparison](../evals/streets/RESULTS.md#reading-house-data-on-demand).

## Download the house index for offline use

Install the reader as above, then run the following. Allow 2.5 GB of temporary space while the script assembles, verifies and extracts the nine archive parts.

```sh
bash scripts/restore-dataset.sh houses
node evals/streets/on-demand/lookup.mjs --offline "10 Downing Street, London"
```

In JavaScript, use `await open({ offline: true })` and omit `db.stats()`. This opens the 1,170,439,598 bytes of index files under `datasets/v1/houses/` without making network calls. The npm packages still cover place-level geocoding.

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
