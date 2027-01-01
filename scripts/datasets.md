# Public map downloads

The [v1 manifest](https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/manifest.json) lists the experimental reader, country files and house index. Every public key starts with `v1/`. A new layout gets its own root such as `v2/`, so the current reader can keep using the same offsets and checksums.

The client reads directly from Cloudflare R2 over HTTPS. No Worker or Cloudflare login is required. Cloudflare [rate-limits the development hostname](https://developers.cloudflare.com/r2/platform/limits/#rate-limiting-on-managed-public-buckets-through-r2dev). Use the offline download for sustained traffic.

## Read houses on demand

From the repository root, install the pinned JavaScript reader once. The commands below use Node 24. They don’t require an SDK build.

```sh
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

The first GPS lookup downloads a 4.72 MB directory. Text search uses a 21.99 MB directory that also supports GPS. Each directory is checked by SHA-256 and cached under `datasets/v1/cache/`. The reader fetches additional compressed pages with HTTP Range and keeps recently decoded pages in memory.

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

The [country archive](https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/countries/countries.tar) contains 46,680,466 bytes of Brotli data under `br/`. Individual files are also available, for example [FR.bin](https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/countries/FR.bin). The [manifest](https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/countries/manifest.json) lists their archive paths and checksums. The SDK’s `baseUrl` and Worker R2 binding expect a [complete asset export](../README.md#hosting-assets).

## Data credits

The [download notice](https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/NOTICE.txt) covers the derivative address database, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [Photon](https://download1.graphhopper.com/public/), under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The town and country files adapt [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Wikidata and QRank contribute CC0 data. The reader code is MIT licensed.
