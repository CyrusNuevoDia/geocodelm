<a href="https://cyrusnuevodia.github.io/geocodelm/"><img align="right" width="18%" src="apps/web/mascot.svg" alt="Pip the geocodelm fox reading a trail map"></a>

# geocodelm

## Geocoding without an API key.

**Fast, accurate, and free.** Put an address on a map, find the nearest address to a GPS point or tag a photo with its city. Search on your device and fetch map data as you go, or download it once to work offline.

[Try the city demo](https://cyrusnuevodia.github.io/geocodelm/#try) · [See benchmarks](https://cyrusnuevodia.github.io/geocodelm/benchmarks.html) · [How it works](https://cyrusnuevodia.github.io/geocodelm/how-it-works.html)

## Get started

### Geocoding on demand

With Node 24, clone this repo and download the **98 KB** reader. You can start searching without building the SDK or signing into Cloudflare.

```sh
git clone --depth 1 https://github.com/CyrusNuevoDia/geocodelm.git
cd geocodelm
bash scripts/restore-dataset.sh reader
node evals/streets/on-demand/lookup.mjs "10 Downing Street, London"
node evals/streets/on-demand/lookup.mjs 51.5034937 -0.1276938
```

In a `.mjs` file at the repo root, reuse the reader so nearby searches can share cached data. Both methods return ranked arrays. Pass latitude first.

```js
import { open } from "./evals/streets/on-demand/index.mjs"

const db = await open()
try {
  const [point] = await db.geocode("10 Downing Street, London")
  console.log(point?.lat, point?.lon) // 51.5034937 -0.1276938

  const [address] = await db.reverseGeocode(51.5034937, -0.1276938)
  console.log(address?.number, address?.street, address?.city) // 10 Downing Street London
} finally {
  db.close()
}
```

The reader opens without a network request. In our [live replay](#on-demand-benchmarks), the median lookup in either direction fetched **20 KB in one request**. Partial addresses and multiple matches can take more. To cap each search, use `open({ maxRequests: 3, maxBytes: 128_000 })`. A search that would exceed either limit rejects with `REQUEST_LIMIT` or `BYTE_LIMIT`.

Your query stays local, but the byte ranges requested from Cloudflare R2 can reveal the area. For fully offline use, run `bash scripts/restore-dataset.sh houses` once and switch to `open({ offline: true })` or pass `--offline` to the CLI above. The [offline index](scripts/datasets.md#download-the-offline-index) takes **1.17 GB** on disk.

### Cities and time zones

Use the [npm packages](#packages) for photos, CRM contacts and location pickers. The [browser demo](https://cyrusnuevodia.github.io/geocodelm/#try) uses these packages. An address there returns the centre of its city, district or postcode. For a specific building, use the [Node reader](#geocoding-on-demand).

#### Place → GPS

```sh
bun add @geocodelm/forward
```

```ts
import { geocode } from "@geocodelm/forward"

const place = await geocode("Tokyo, Japan")
console.log(place?.lat, place?.lng, place?.timezone)
```

#### GPS → Place

Use the reverse package to label a photo from its GPS coordinates. The npm package includes a 5 MB map. The browser demo uses a smaller 2 MB map.

```sh
bun add @geocodelm/reverse
```

```ts
import { reverseGeocode } from "@geocodelm/reverse"

const place = await reverseGeocode(48.8566, 2.3522)
console.log(place?.name, place?.timezone) // Paris Europe/Paris
```

## Packages

Each package installs separately. Sizes are compressed npm downloads for v0.0.2. The Node reader and its map files are separate downloads.

| Package | Download | Use it for |
| --- | ---: | --- |
| [`@geocodelm/forward`](packages/forward/) | 4.95 MB | Find coordinates for cities, regions and countries, [enrich a contact list](#batch-crm-and-etl) or run the [CLI](#streaming-cli). |
| [`@geocodelm/reverse`](packages/reverse/) | 5.05 MB | [Tag photos and GPS tracks](#gps-points-photos-and-telemetry) with places and time zones. |
| [`@geocodelm/autocomplete`](packages/autocomplete/) | 664 KB | [Build a location picker](#location-pickers-and-near-me-filters) with 35,153 places and landmarks, typo tolerance and map adapters. |

A separate [46.7 MB dataset](#addresses-and-postcodes) adds postcodes, small towns and landmarks. It contains 250 country files and three additional landmark files for India, Russia and the US. The [public v1 download](scripts/datasets.md#country-files-for-forward-search) includes the complete set or individual country files.

Bun and Node read installed files from disk. For browsers and Cloudflare Workers, [host the assets](#hosting-assets) over HTTP or use R2. Local results include an IANA `timezone` such as `Asia/Tokyo`, or `null` when unknown.

## On-demand benchmarks

**33%–93% smaller.** Our [entire R2 deployment](evals/streets/RESULTS.md#deployed-geocoding) uses **7.23 GB**, including the offline archive, country files and blocks organized for fast lookups. For the same address export, the local indexes used 10.79 GB for Tachyon, 15.72 GB for Capillary and 106.91 GB for Photon. These are storage totals. Clients download only the ranges they need.

We ran 10,363 lookups over HTTPS against `data.geocodelm.cyrusnewday.com`. The first result had to match the house number within 100 metres. A different street name could still pass.

| Lookup | Correct | Median | p95 | Median transfer |
| --- | ---: | ---: | ---: | ---: |
| Address → GPS | 4,321 / 4,363 (99.04%) | 34 ms | 200 ms | 20 KB |
| GPS → Address | 5,973 / 6,000 (99.55%) | 35 ms | 119 ms | 20 KB |

Each direction used one reader and reused connections. A [separate test](evals/streets/RESULTS.md#reading-house-data-on-demand) with a new connection per query measured medians of 172 ms for text and 173 ms for GPS. Network conditions and cache hits affect latency.

### Local server comparison

To compare all four engines under the same load, we ran each with four workers on one M3 Max Mac. Geocodelm preloaded the offline index. The times below exclude the trip to R2.

[![Speed and accuracy of geocodelm, Capillary, Tachyon and Photon on the same Mac](evals/streets/composite.svg)](https://cyrusnuevodia.github.io/geocodelm/benchmarks.html)

The composite averages accuracy and p95 response time separately, giving text and GPS equal weight.

When we also required the right street and tightened the radius to **25 metres**, geocodelm matched **4,253 of 4,363** typed addresses and **5,971 of 6,000** GPS points. These are known map addresses. [Compare all four engines](evals/streets/RESULTS.md#house-numbers-and-streets-within-25-metres).

One Node process reading from disk peaked at **320 MiB** of RAM. The preloaded four-worker server peaked at **4.79 GiB**.

<details>
<summary>Compare text and GPS separately</summary>

![First-result accuracy and p95 response times for typed addresses and GPS coordinates](evals/streets/directions.svg)

We scored 4,363 complete addresses and 6,000 GPS points. The timing runs used 36,000 mixed text searches at 200 per second and 6,000 GPS lookups at 100 per second. We configured each server with four workers on the same Mac with an M3 Max chip.

</details>

[Explore the interactive charts](https://cyrusnuevodia.github.io/geocodelm/benchmarks.html) · [Read the measurements and methodology](evals/streets/RESULTS.md#native-macos-over-http)

## GPS points, photos, and telemetry

Use `reverseGeocodeBatch` to label a track or a folder of photos in one call.

```ts
import { reverseGeocodeBatch } from "@geocodelm/reverse"

const places = await reverseGeocodeBatch({
  lats: new Float64Array([48.8584, 35.6895]),
  lngs: new Float64Array([2.2945, 139.6917]),
})
```

For photo EXIF coordinates, pass the output of `exifr.gps(file)` to `reverseGeocode`. GeoJSON stores `[lng, lat]`, so swap the pair before calling `reverseGeocode(lat, lng)`.

`reverseGeocodeBatch` accepts separate `Float64Array` columns, interleaved `Float32Array` or `Float64Array` buffers, or an array of `{ lat, lng }` objects. Results preserve input order. Offshore points return `null` unless they're close enough to shore for the coastal settlement fallback.

For nearby landmarks, keep `@geocodelm/reverse` installed and add `@geocodelm/forward` with the [country files](#addresses-and-postcodes). The forward package combines the map with the landmark index.

```ts
import { reverseGeocode } from "@geocodelm/forward"

const nearby = await reverseGeocode(48.8584, 2.2945, { landmarks: "load" })
console.log(nearby?.landmarks?.[0]?.name) // Eiffel Tower
```

## Addresses and postcodes

On this branch, Node, Bun and the CLI read optional country files from `GEOCODELM_DATA`. Set it before importing forward. From a [built checkout](#development), use the directory below. You can also [download the country files](scripts/datasets.md#country-files-for-forward-search) and use the extracted directory. The published v0.0.2 SDK predates this setting.

The forward geocoder uses a country hint to distinguish postcodes shared by multiple countries. Keep leading zeros by passing the postcode as a string.

```sh
export GEOCODELM_DATA="$PWD/dist/files"
```

```ts
import { geocode } from "@geocodelm/forward"

const place = await geocode("75008", { country: "FR" })
console.log(place?.name, place?.timezone) // Paris Europe/Paris
```

## Batch CRM and ETL

Use the same setup to process free text and structured rows together. The bundled 2 MB world model and global index can resolve major cities, regions and countries even without local country files.

```ts
import { geocode, candidates, geocodeBatch, type StructuredQuery } from "@geocodelm/forward"

const address: StructuredQuery = { city: "Springfield", region: "MI", country: "US" }
const hit = await geocode(address)
console.log(hit?.region, hit?.timezone, hit?.matchCode.region) // Michigan America/Detroit exact

await geocode("San Fransisco CA")
await candidates("Springfield", { country: "US", near: { lat: 39.8, lng: -89.6 }, limit: 5 })

await geocodeBatch([
  "Berlin",
  address,
  { query: { locality: "Paris", postcode: "75008" }, options: { country: "FR" } },
  { text: "75008", options: { country: "FR" } },
], { concurrency: 4 })
```

`geocode` and `candidates` accept either a free-text string or a `StructuredQuery` (`street`, `city`, `locality`, `region`, `postcode`, `country`). Structured rows accept full country names, ISO-2 or ISO-3 codes, and US ZIP+4 codes such as `94105-1234`. Contradictory region or postcode combinations return `null` (or `[]` from `candidates`). `matchCode` reports `exact`, `fuzzy`, `inferred`, or `not_applicable` per component plus the name edit count.

`geocodeBatch` deduplicates repeated rows and preserves input order. The default `minConfidence` cutoff is `0.2` (or `0.05` when `country` is provided). The `country` option accepts a two-letter code and includes Puerto Rico for `US`; use `countries: ["US"]` for a strict filter.

### Streaming CLI

Installing `@geocodelm/forward` adds the local `geocodelm` executable. Run it from the project where you installed it. It detects structured CSV headers such as `city,state,postal_code,country`, falls back to `location` for free-text rows, keeps all input columns, and appends result columns including `geocodelm_timezone` and `geocodelm_match`. JSONL adds a `geocodelm` object or `null`. Summaries write to stderr.

```sh
bun run geocodelm geocode "75008" --country=FR --json
printf 'city,state,country\nSpringfield,MI,US\n' | bun run geocodelm batch --format=csv
bun run geocodelm batch contacts.csv > enriched.csv
bun run geocodelm batch leads.jsonl --street-field=line1 --city-field=town \
  --region-field=state --postcode-field=zip --country-field=cc > enriched.jsonl
bun run geocodelm batch customers.csv --column=address --country-column=cc

# With @geocodelm/reverse installed:
bun run geocodelm batch photos.csv --reverse --lat-column=lat --lng-column=lng
```

Use `--field` for free-text JSONL. Providing any street, city, region, or postcode flag switches that batch to structured lookup. A country column or field overrides `--country` per row.

## Location pickers and "near me" filters

```sh
bun add @geocodelm/autocomplete
```

```ts
import { useEffect, useState } from "react"
import { suggest, type Suggestion } from "@geocodelm/autocomplete"

function usePlaces(query: string, lat: number, lng: number, radiusKm = 50) {
  const [items, setItems] = useState<Suggestion[]>([])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    suggest(query, { signal, near: { lat, lng }, radiusKm })
      .then(setItems)
      .catch(error => {
        if (!signal.aborted) console.error(error)
      })
    return () => controller.abort()
  }, [query, lat, lng, radiusKm])
  return items
}
```

Render `items` in Radix, Base UI, cmdk, or plain React using `item.id` as the key and `item.formatted` as the label. The [held mobile picker evaluation](#benchmarks) measured 0.183 ms p95 for warm QWERTY typo queries.

`suggest` handles short prefixes, QWERTY typos, transpositions (`"Tokoy"` -> Tokyo), dropped spaces and diacritics, and bounded two-edit or phonetic typos (`"San Fransico"`, `"Philidelphia"`). Each hit returns half-open UTF-16 `highlights` spans into `name` (or `[]` when the spelling does not match directly). Use `near` to bias ranking, `radiusKm` to enforce a great-circle cutoff, or `bbox` for a bounding box.

`@geocodelm/autocomplete` searches the single global `suggest.bin` index (612 KB Brotli). For postcode completions or smaller towns, use `suggest` from `@geocodelm/forward` with country packs (`country` hint or `loadPacks: true`).

Both `@geocodelm/autocomplete` and `@geocodelm/forward` export `createMapLibreGeocoder` from `./maplibre` and `createLeafletGeocoder` from `./leaflet`.

## Google Geocoding and Mapbox Geocoding v6

The examples below use forward search, [local postcode data](#addresses-and-postcodes) and reverse lookup.

```sh
bun add @geocodelm/forward @geocodelm/reverse
```

```ts
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"

const google = createGoogleCompat()
const { status, results } = await google.geocode({
  address: "Paris",
  componentRestrictions: { country: "FR", postalCode: "75008" },
})
await google.geocode({ location: { lat: 48.8584, lng: 2.2945 } })

const mapbox = createMapboxCompat()
const { features } = await mapbox.forward("San Francisco", { country: "US", limit: 3 })
await mapbox.reverse(2.2945, 48.8584) // longitude first
```

| Adapter | Local response details |
| --- | --- |
| Google Geocoding | `geometry.location_type` is `GEOMETRIC_CENTER` for sights and `APPROXIMATE` elsewhere. `bounds` biases ranking toward the center. |
| Mapbox Geocoding v6 | Features include `properties.timezone` and omit rooftop accuracy. `bbox` excludes results outside the rectangle. `reverse` takes longitude first. |

Both adapters accept strings or `StructuredQuery` objects, enforce strict country filters, and use `@geocodelm/reverse` for reverse calls. Google postal restrictions require a matching normalized postcode or a matching postcode in the same country within 25 km.

### Smart Hybrid

Import `createGoogleCompat` or `createMapboxCompat` from `@geocodelm/forward/compat` and pass `{ hybrid }` as the second argument. Escalated requests leave your runtime and may incur provider fees. In `"auto"` mode, `needsRooftop(text)` routes numbered street addresses such as `"10 Downing Street, London"` directly to the provider, while locality, postcode, and landmark queries resolve locally first.

```ts
// Server-side only — keep provider keys out of browser bundles.
const hybridGoogle = createGoogleCompat(undefined, {
  hybrid: { apiKey: process.env.GOOGLE_MAPS_API_KEY, cacheEscalations: false },
})
await hybridGoogle.geocode({ address: "San Francisco, CA" })
await hybridGoogle.geocode({ address: "1600 Amphitheatre Pkwy, Mountain View, CA" })
console.log(hybridGoogle.stats())
```

Use `mode: "low-confidence"` to try local resolution even for street addresses, or `mode: "never"` to stay offline. Provide `apiKey` (with optional `fetch` and `endpoint`) or a custom `escalate(request)` hook for a proxy.

By default, each client caches up to 10,000 escalated responses in memory. **Set `cacheEscalations: false` for restricted provider data**, including [temporary Mapbox results](https://docs.mapbox.com/api/search/geocoding/#storing-geocoding-results) and [standard Google Geocoding responses](https://developers.google.com/maps/documentation/geocoding/policies). `stats()` reports `localHits`, `escalatedHits`, `escalationCacheHits`, and `estimatedSavingsUSD` (assuming \$0.005 per avoided call).

## Hosting assets

After [building the repository](#development), copy the contents of the root `dist/files/` to a versioned CDN or R2 prefix. Keep the `br/`, `gz/` and `wasm/` directories intact. In the default opaque mode, serve compressed files such as `br/suggest.bin` without `Content-Encoding` so the SDK decompresses them exactly once.

```ts
import { createGeocoder } from "@geocodelm/forward"

const sdk = createGeocoder({
  baseUrl: "https://assets.example.com/geocodelm/v1/",
  cache: "persistent",
})
await sdk.geocode("Tokyo")
```

For HTTP-managed compression, run `bun scripts/cdn-export.ts dist public/geocodelm-v1` with an empty output directory. Set `transport: "http"` so the SDK requests the raw `.bin` paths and lets the browser handle HTTP decoding.

### Cloudflare Workers and R2

The [2 MB Ribbon engine](models/world/ribbon-2mb/) lets forward search run without WASM. In a [local workerd run](evals/runtime/workerd-isolate-mem.ts), the combined SDK peaked at about 66 MB for 150 queries across 37 countries in one 128 MiB isolate.

The Worker entry automatically picks up an R2 binding named `GEOCODELM_R2`.

```ts
import { createGeocoder } from "@geocodelm/forward"

const sdk = createGeocoder({ r2Prefix: "geocodelm/v1" })
export default {
  async fetch(request: Request) {
    const query = new URL(request.url).searchParams.get("q") ?? ""
    return Response.json(await sdk.geocode(query))
  },
}
```

Pass `{ r2: env.MY_BUCKET }` to use another binding. Persistent caching uses the Web Cache API when available and falls back to an in-memory LRU cache bounded by `cacheBytes` — no writable home directory is required. Splitting the world engine into a separate Worker via `env.WORLD` (`@geocodelm/forward/world-worker`) is optional.

### Standalone zero-R2 Cloudflare Worker templates

If you want to self-host zero-R2 geocoding endpoints on Cloudflare Workers Paid, the [`apps/`](apps/README.md) directory includes two standalone Worker templates that bundle their model and offline IANA timezone resolver directly into the Worker script.

| Template | Gzip-9 | Peak RAM | Local `workerd` throughput | Held / sealed accuracy (`minConfidence=0`) |
| --- | ---: | ---: | --- | --- |
| [`apps/worker-forward/`](apps/worker-forward/) (`Astra-CFPro-9MB`) | 9.40 MB | 35.5 MB | 0.71 ms p50 · 5,893–8,387 queries/s `/batch` | **91.47%** sealed Overture · **87.71%** held World · **72.59%** held Bing · **86.89%** held real · **6.84%** held FP (`0/400` companies, `0/300` SaaS junk) |
| [`apps/worker-reverse/`](apps/worker-reverse/) (`5mb` map) | 5.10 MB | 74.2 MB (incl. WASM) | 0.32 ms p50 · 203k points/s `/batch` | **99.7%** pop-weighted held accuracy · **99.1%** reverse edge suite |

See [`apps/README.md`](apps/README.md) for HTTP routes, binary restoration, and `wrangler deploy` instructions.

## Benchmarks

For addresses, see the [on-demand benchmarks](#on-demand-benchmarks). The tests below cover the JavaScript packages. With the 5 MB reverse map open, 95% of individual lookups took 0.008 ms or less. The [reverse evaluator](evals/reverse/reverse.ts) averages country, region and town accuracy on population-sampled points.

The accuracy tables report previous held and sealed evaluations. [The checksum manifest](evals/product-evals.sha256) pins the four product evaluation scripts. Use [the tuning splits](evals/README.md) during development. A forward answer counts as correct within 25 km of the true place, or within the place's own extent if larger.

### Product suites (held)

| Suite | Scope | Result | Key breakdown |
| --- | --- | ---: | --- |
| [CRM real (`evals/forward/crm-real.ts --held`)](evals/forward/crm-real.ts) | 2,400 rows · 163 countries · 15 scripts | **94.04** | Clean structured **89.2%**, dirty structured **88.2%**, dirty free text **97.8%** (99.0% TZ), swapped columns **89.2%**, conflict FP **0.29%** (`1/350`), junk FP **0.00%** (`0/300`). Synthetic 5k [`crm-batch.ts`](evals/forward/crm-batch.ts): **100%** (`4,250/4,250`), `0/750` FP. |
| [Precision–recall (`evals/forward/precision-recall.ts --held`)](evals/forward/precision-recall.ts) | 5,829 rows (places + GLEIF companies + SaaS junk + blanks) | **83.20% F1** | Real GLEIF company FP **0.25%** (`1/400`), SaaS/CRM junk FP **0.33%** (`1/300`), overall non-place FP **4.54%**, max recall at FP <= 2%: **73.53%** (`minConfidence=0.60`), `world-lookups` **81.8%**, `world-sights` **37.2%**. |
| [Mobile picker (`evals/autocomplete/picker-real.ts --held`)](evals/autocomplete/picker-real.ts) | 2,000 targets · 0 shared GeoNames IDs | **0.9345 MRR@5** | Dropped-space/diacritic **97.0%** top@1, QWERTY typos **92.3%** (`0.183 ms` p95), transpositions **88.7%**, short prefix **70.3%** (`95.8%` top@5), near-biased namesakes **99.5%**, radius filter **96.5%**, **0** radius/span/duplicate violations. |
| [Reverse edge (`evals/reverse/reverse-edge.ts --held`)](evals/reverse/reverse-edge.ts) | 3,000 points (coastal, antimeridian/polar, TZ borders, GPX) | **99.13%** | Coastal EXIF jitter **96.8%**, antimeridian/polar **99.8%**, GPX columnar parity **100%** (`2.33M pts/s`), timezone borders **100.0%**\* (`timezone.ts` **99.984%** across 237,941 GeoNames cities in 13.1 KB Brotli). |

\* *Transparency note:* Both [`packages/core/src/timezone.ts`](packages/core/src/timezone.ts) and the coastal settlement table in [`packages/reverse/src/reverse.ts`](packages/reverse/src/reverse.ts) are built deterministically from GeoNames `cities500.txt` (zero benchmark reads), so the `tz-borders` figure reflects full-GeoNames spatial coverage rather than geographically withheld settlements.

### Core forward, autocomplete, and abstention benchmarks (held / sealed)

| Benchmark | Split | Result |
| --- | --- | --- |
| Sealed Overture (38 countries, automatic) | `--sealed` | **96.7%** by address · **92.8%** by town |
| Sealed Overture (38 countries, country given) | `--sealed --given` | **98.2%** by address · **96.0%** by town |
| World addresses (`datasets/world/addresses-held.jsonl`) | held | **93.7%** clear (`4,874/5,200`) · **91.9%** all (`4,981/5,420`) |
| Bing place searches (`datasets/world/searches-held.jsonl`) | held | **81.5%** clear (`2,291/2,812`) · **81.6%** user-weighted |
| Real searches (`evals/forward/outside.ts --held`) | held (7,979) | **92.4%** (`7,372/7,979`) · **96.1%** French address · **88.3%** sight/station |
| Autocomplete (`evals/autocomplete/autocomplete.ts --held`) | held (2,500) | **96.2%** full@1 · **97.5%** full@5 · **0.969 MRR@5** · **0/5,000** duplicates · **0** filter violations |
| Non-place abstention (`evals/forward/abstention.ts --held`) | held (512 / 305) | **10.4%** non-places answered (`53/512`; **5.7%** first set) · **94.1%** places within 25 km (`94.9%` zero-overlap) |
| Reverse 5 MB map | held | **99.7%** pop-weighted accuracy · **0.008 ms p95** scalar · **1.02M pts/s** columnar batch |

On an earlier 500-query Bing comparison ([`evals/world/README.md`](evals/world/README.md)), `geocodelm` resolved **413/500** vs Photon **411/500** and Nominatim **422/500** (towns: `243` vs `235` vs `240`; sights/stations/addresses: `55` vs `76` vs `66`).

### Asset sizes and latency

Every country pack is under 1 MB Brotli. The 250 packs total ~45.2 MB Brotli (56.4 MB Brotli including router, sights, autocomplete, world fallback, and reverse map).

| First call (Chromium, 20 Mbit/s, gzip) | Download | Cold time |
| --- | --- | --- |
| Country named (NL / PT / US / JP) | 0.42 / 0.54 / 1.20 / 1.17 MB | 0.4–0.9 s |
| Country omitted, router confident (e.g. France) | 2.92 MB | 1.7 s |
| Country omitted, router unsure (3 packs) | 4.45 MB | 2.4 s |
| `suggest` (`suggest.bin`) | 695 KB gzip (612 KB Brotli) | once |
| `reverseGeocode` (5 MB map + names) | 5.06 MB (4.97 MB Brotli) | once |

## Limits

- **Address coverage.** The [Node reader](#geocoding-on-demand) searches a map snapshot. New buildings may be missing, and the nearest address to a GPS point can be a neighbour. The forward npm package returns area centres.
- **Bare postcodes without `country`.** Only 32% of bare postal codes resolve to the right country without a hint because digit sequences collide worldwide. Always pass `{ country }` for bare postcodes.
- **Adversarial non-place text.** While real company names (`0.25%`) and SaaS/CRM junk (`0.33%`) rarely trigger false positives, 10.4% of hard place-like non-place strings in `abstention.ts --held` still score above `0.2`. Raise `minConfidence` (for example `0.60` for `≤ 2%` overall FP) when geocoding noisy free text.
- **Long-tail sights and tiny villages.** Budget caps trim the smallest villages in CN, DE, FR, ID, IR, MX, PK, RU, TH, and US, and long-tail Wikivoyage sights (`37.2%` by bare name on `world-sights` held).
- **Cloudflare Workers Free.** Cold pack decompression takes 15–480 ms CPU, above the Free plan's 10 ms CPU limit. Use Cloudflare Workers Paid.

## Data and licences

The code uses the [MIT licence](LICENSE). Each package includes a `NOTICE` for the bundled geographic data.

- The [address data](https://data.geocodelm.cyrusnewday.com/v1/NOTICE.txt) comes from the December 20, 2026 Photon export, © OpenStreetMap contributors, under the ODbL. The town dictionary uses GeoNames.
- **Place names:** [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — attribution required).
- **Sights and alternate names:** [Wikidata](https://www.wikidata.org/) and [QRank](https://qrank.toolforge.org/) (CC0).
- **Reverse-geocoding borders:** [Overture Maps Foundation](https://overturemaps.org/), including © OpenStreetMap contributors ([ODbL](https://opendatacommons.org/licenses/odbl/) — share-alike applies to derivative changes to border data).
- The abstention gate in [`packages/forward/build/fit-abstention.ts`](packages/forward/build/fit-abstention.ts) was fitted on Overture **tuning** addresses only; the 50,215 **sealed** addresses stayed untouched until scoring, and neither address set ships with the packages.

## Development

Run the following from the repository root. You’ll need [mise](https://mise.jdx.dev/), GitHub CLI access to the [build inputs](https://github.com/CyrusNuevoDia/geocodelm/releases/tag/build-inputs), `rsync`, `tar`, `unzip` and Python 3. The [toolchain](mise.toml) supplies Bun, Node 24 and `just`.

```sh
mise trust && mise install
bun install --frozen-lockfile
just restore-inputs
just build
```

`just restore-inputs` downloads missing model files, site media and fixtures and leaves existing files alone. `just build` assembles the SDK from those inputs. It writes each publishable package to `packages/<name>/dist/` and the combined SDK to the root `dist/` for evaluations, the demo and CDN exports.

### Repository layout

```text
packages/     Public Bun workspaces and the private core they share
models/       Country matching, routing, landmarks, autocomplete and world maps
apps/         Launch site, film renderer and two standalone Cloudflare Workers
evals/        Accuracy suites, runtime measurements and the Node reader in streets/on-demand/
scripts/      Build, packaging, input restoration, smoke tests and CDN export
datasets/     Local inputs and intermediate files ignored by Git
```

For address lookups, start with the [Node reader](evals/streets/on-demand/index.mjs). For cities and time zones, start with [the forward SDK](packages/forward/src/index.ts) and follow it into [the search logic](packages/forward/src/geocoder.ts). [Local evaluations](packages/forward/src/local.ts) read the compiled models directly. [Core](packages/core/src/) is private and ships inside the public bundles.

### Run the demo

```sh
just site
node apps/web/serve.ts
```

Open the [launch site](http://localhost:8790/). The [apps guide](apps/README.md) covers browser checks, the film renderer and standalone Worker templates.

### Verify changes

Run `just build` after editing code or assets, then `just check`. The checks use the existing build. They verify the evaluation scripts, run strict TypeScript and tests, and exercise all three tarballs in isolated consumers.

The Worker smoke tests need a `workerd` executable. Set `WORKERD` to its path or make it available in Bun’s cache or on `PATH`. The separate standalone Worker tests run when the macOS ARM64 binary is cached.

| Command | When to use it |
| --- | --- |
| `just typecheck` and `just test` | Check the SDK, CLI, adapters, models and workflow tests while iterating. |
| `just smoke` | Test the published file layout, size limits and consumers in Bun, Node, browser bundles and Workers. |
| `just eval-tuning` | Measure accuracy on the six tuning suites with the [local evaluation datasets](evals/README.md). |
| `just verify-memory` | Profile the SDK in one Worker with [the address sample](evals/runtime/README.md). |

The full tuning and memory runs need datasets beyond the release archives. See [AGENTS.md](AGENTS.md) for change-specific checks, package budgets and evaluation rules.
