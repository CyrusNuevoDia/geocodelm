# Public map downloads

The [on-demand reader](https://data.geocodelm.cyrusnewday.com/v7/manifest.json) reads small ranges for street addresses, GPS coordinates and towns. The [v1 offline archive](https://data.geocodelm.cyrusnewday.com/v1/manifest.json) still works offline. Country files also stay under `v1/`.

Cloudflare serves the files directly from R2 through its cache. You don’t need a Worker, a Cloudflare account or an API key.

## Geocoding on demand

From the repository root, install the pinned JavaScript reader once. The commands below use Node 24. They don’t require an SDK build.

```sh
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

The 97,644-byte reader archive includes the JavaScript engine, its license and a 52,591-byte GPS directory. The restore command also installs the SDK’s 19,568-byte place directory (117,212 bytes in total). Opening the installed reader makes **zero network requests**. These medians cover all map response bodies for a complete lookup with an empty cache. See [the live benchmark](../evals/streets/RESULTS.md#reading-house-data-on-demand) for cold connections, repeat queries and larger searches.

| Input | What the reader fetches first | Median total | Median GETs |
| --- | --- | ---: | ---: |
| Address with a house number and city | A block of addresses, coordinates and postcodes | 20 KB | 1 |
| GPS | A rectangle with the surrounding 100 metres of addresses | 20 KB | 1 |
| Town name | Top results for primary spellings | 6 KB | 1 |

For a single result, use a complete address with a comma before the city. If a block lacks a complete match, the reader searches the v5 street or town index. Partial inputs and requests for multiple results can also fetch the 746 KB street directory and individual city buckets. Both address paths read the same tiles. A broad prefix can require a further 2.93 MB number index. The reader verifies whole directories by SHA-256 and caches them under `datasets/v2/cache/`.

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

## Download the offline index

Install the reader as above, then run the following. Allow 2.5 GB of temporary space while the script assembles, verifies and extracts the nine archive parts.

```sh
bash scripts/restore-dataset.sh houses
node evals/streets/on-demand/lookup.mjs --offline "10 Downing Street, London"
```

In JavaScript, use `await open({ offline: true })` and omit `db.stats()`. This opens the 1,170,439,598 bytes of index files under `datasets/v1/houses/` without making network calls. The npm packages use separate maps for cities and time zones.

### Rebuild the delivery files

The v6 builders read the offline archive using the installed engine. Run them from the repository root on a machine with enough memory for the full atlas. The GPS builder also starts six compression workers. Match the files under `datasets/v6/build/` with the [v6 manifest](https://data.geocodelm.cyrusnewday.com/v6/manifest.json). Compare the generated `gps.br` with the installed copy. Its offsets and the GPS range files must come from the same build.

```sh
node evals/streets/on-demand/build-forward.mjs
node evals/streets/on-demand/build-gps.mjs
node evals/streets/on-demand/build-names.mjs
cmp datasets/v6/build/gps.br datasets/v6/reader/gps.br
```

To rebuild the shared tiles and fallback indexes, run the following in order. The address builder uses the tile offsets from the first step. Compare the digests printed for files under `datasets/v5/build/` with the [current manifest](https://data.geocodelm.cyrusnewday.com/v7/manifest.json).

```sh
node evals/streets/on-demand/build-tiles.mjs
node evals/streets/on-demand/build-addresses.mjs
node evals/streets/on-demand/build-centres.mjs
node evals/streets/on-demand/build-towns.mjs
```

The manifest lists the current files across versioned paths. Keep the v1 archive and countries, v2 street postings and number index, v5 tiles and search data, v6 reader and direct lookup files, and v7 street directory and city buckets together. The v7 directory and city buckets are pinned downloads. Older checkouts that fetch v4 tiles need the current on-demand code. The offline archive is unchanged.

### Rebuild the SDK metadata

The [v8 manifest](https://data.geocodelm.cyrusnewday.com/v8/manifest.json) extends v7. The address and GPS blocks stay unchanged. One file contains city buckets for forward queries and boundary tiles for reverse queries. Each lookup reads just the relevant range. The [notice](https://data.geocodelm.cyrusnewday.com/v8/NOTICE.txt) covers the source data and adaptations.

Start with the v1 offline index, the restored 5 MB model and `just build`. Set `CXX` and `WASM_LD` if the WebAssembly-capable Clang and linker are outside your path. Building the SDK from the pinned files doesn’t require either tool.

```sh
sh models/reverse/build/wasm.sh geometry
node evals/streets/on-demand/build-bounds.mjs
node evals/streets/on-demand/build-localities.mjs
```

Check `datasets/v8/build/files.json` against the manifest. The first pass groups actual indexed positions by city and administrative region. The reader resolves overlapping boxes against the polygons. For mapped addresses on small islands missing from the simplified coastline, the builder accepts a nearby region only if samples in the first ring that reaches land agree. Open water without an address still returns `null`.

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
