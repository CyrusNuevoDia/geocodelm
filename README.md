# geocodelm

Geocode GPS points from tracks and photos, enrich dirty CRM exports, and power multilingual location pickers locally — with zero per-request API billing, zero rate limits, and zero queries leaving your runtime.

Try the [live offline workbench](https://cyrusnuevodia.github.io/geocodelm/) or read [how the models fit in a few megabytes](https://cyrusnuevodia.github.io/geocodelm/how-it-works.html).

## Packages

Install only the piece your app needs. There is no umbrella `geocodelm` package.

| Package | Tarball | What it does |
| --- | ---: | --- |
| `@geocodelm/autocomplete` | 669 KB | Global typo-tolerant suggestion index (`suggest.bin`, 35,153 places and sights) with MapLibre and Leaflet adapters. |
| `@geocodelm/reverse` | 5.05 MB | Offline 5 MB reverse-geocoding map, coastal settlement fallback, and IANA timezone lookup from GPS coordinates. |
| `@geocodelm/forward` | 4.95 MB | Pure-JS 2 MB world model (`0` WASM), free-text and structured lookup, `geocodeBatch`, streaming CLI, map adapters, and Google / Mapbox v6 compatibility. |
| `@geocodelm/data` | 46.7 MB | All 250 country packs plus 3 split sights packs (`IN`, `RU`, `US`) for offline Bun, Node, Docker, and CLI jobs. |

Bun and Node read bundled assets locally. In browsers and Cloudflare Workers, serve the assets over HTTP/CDN or bind an R2 bucket as shown in [Hosting assets](#hosting-assets). Every local result includes an offline IANA `timezone` such as `Asia/Tokyo`, or `null` if unknown.

Local models resolve places to a town, district, postcode, or landmark. Street addresses identify their locality rather than an individual rooftop; enable [Smart Hybrid](#smart-hybrid) when a workflow requires rooftop coordinates.

## GPS points, photos, and telemetry

```sh
bun add @geocodelm/reverse
```

```ts
import { reverseGeocode, reverseGeocodeBatch } from "@geocodelm/reverse"

const tokyo = await reverseGeocode(35.6895, 139.6917)
console.log(tokyo?.name, tokyo?.timezone) // Tokyo Asia/Tokyo

const places = await reverseGeocodeBatch({
  lats: new Float64Array([48.8584, 35.6895]),
  lngs: new Float64Array([2.2945, 139.6917]),
})
```

For photo EXIF coordinates, pass the output of `exifr.gps(file)` to `reverseGeocode`. GeoJSON stores `[lng, lat]`, so swap the pair before calling `reverseGeocode(lat, lng)`.

`reverseGeocodeBatch` accepts separate `Float64Array` columns, interleaved `Float32Array` or `Float64Array` buffers, or an array of `{ lat, lng }` objects, and preserves input order. On warm 100,000-point columnar batches, the [telemetry benchmark](bench/reverse-telemetry.ts) processed **1.02M points/s** (and **2.33M points/s** on 500-point GPX batches in [`bench/reverse-edge.ts`](bench/reverse-edge.ts)). Points at sea return `null`; coastal GPS jitter within a few hundred meters of shore falls back to the nearest coastal settlement. To attach nearby landmarks, install `@geocodelm/forward` and `@geocodelm/data` and call forward's `reverseGeocode` with `{ landmarks: "load" }`.

## Batch CRM and ETL

```sh
bun add @geocodelm/forward @geocodelm/data
```

`@geocodelm/forward` detects `@geocodelm/data` automatically in Bun and Node. Without `@geocodelm/data`, the bundled 2 MB world model and global index still resolve major cities, regions, and countries; install `@geocodelm/data` (or point `baseUrl` / `r2` at hosted packs) for postcodes, smaller towns, and landmarks.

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

`geocodeBatch` deduplicates repeated rows and preserves input order. Pass a `country` hint for bare postcodes and keep leading zeros as strings. The default `minConfidence` cutoff is `0.2` (or `0.05` when `country` is provided). The `country` option accepts a two-letter code and includes Puerto Rico for `US`; use `countries: ["US"]` for a strict filter.

### Streaming CLI

`@geocodelm/forward` ships the `geocodelm` CLI. It detects structured CSV headers such as `city,state,postal_code,country`, falls back to `location` for free-text rows, keeps all input columns, and appends result columns including `geocodelm_timezone` and `geocodelm_match`. JSONL adds a `geocodelm` object or `null`. Summaries write to stderr.

```sh
bunx geocodelm batch contacts.csv > enriched.csv
bunx geocodelm batch leads.jsonl --street-field=line1 --city-field=town \
  --region-field=state --postcode-field=zip --country-field=cc > enriched.jsonl
bunx geocodelm batch customers.csv --column=address --country-column=cc

# With @geocodelm/reverse installed:
bunx geocodelm batch photos.csv --reverse --lat-column=lat --lng-column=lng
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

Render `items` in Radix, Base UI, cmdk, or plain React using `item.id` as the key and `item.formatted` as the label. Warm global index queries run at **0.16–0.20 ms p95**.

`suggest` handles short prefixes, QWERTY typos, transpositions (`"Tokoy"` -> Tokyo), dropped spaces and diacritics, and bounded two-edit or phonetic typos (`"San Fransico"`, `"Philidelphia"`). Each hit returns half-open UTF-16 `highlights` spans into `name` (or `[]` when the spelling does not match directly). Use `near` to bias ranking, `radiusKm` to enforce a great-circle cutoff, or `bbox` for a bounding box.

`@geocodelm/autocomplete` searches the single global `suggest.bin` index (613 KB Brotli). For postcode completions or smaller towns, use `suggest` from `@geocodelm/forward` with country packs (`country` hint or `loadPacks: true`).

Both `@geocodelm/autocomplete` and `@geocodelm/forward` export `createMapLibreGeocoder` from `./maplibre` and `createLeafletGeocoder` from `./leaflet`.

## Google Geocoding and Mapbox Geocoding v6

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

Pass `{ hybrid }` as the second argument to either factory to escalate only queries that need rooftop precision or miss locally. In `"auto"` mode, `needsRooftop(text)` routes numbered street addresses such as `"10 Downing Street, London"` directly to the provider, while locality, postcode, and landmark queries resolve locally first.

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

The packages ship Brotli-compressed assets alongside the reverse WASM module. To host the full dataset on a CDN or public R2 bucket, copy `packs/join/dist/files` under a versioned prefix while preserving `br/` and `wasm/`. In the default opaque mode, serve `.br` objects without a `Content-Encoding` header so the SDK decompresses each file once.

```ts
import { createGeocoder } from "@geocodelm/forward"

const sdk = createGeocoder({
  baseUrl: "https://assets.example.com/geocodelm/v1/",
  cache: "persistent",
})
await sdk.geocode("Tokyo")
```

For browsers without Brotli streams, export raw/br/gz variants with `bun packs/join/build/cdn-export.ts packs/join/dist public/geocodelm-v1` and set `transport: "http"`.

### Cloudflare Workers and R2

`@geocodelm/forward` is **4.95 MB** with **0 WASM**. Its [2 MB Ribbon world engine](forward/ribbon-2mb/) reads directly from the model buffer at **9.9 MB** peak memory. In the [local workerd memory benchmark](bench/runtime/workerd-isolate-mem.ts), a single 128 MiB isolate running `@geocodelm/forward` peaked at **61.8 MB** across 150 worldwide queries from 37 countries (`0` resets).

Bind an R2 bucket as `GEOCODELM_R2` and the Worker entry picks it up automatically:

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

If you want to self-host zero-R2 geocoding endpoints on Cloudflare Workers Paid, the [`workers/`](workers/README.md) directory includes two standalone Worker templates that bundle their model and offline IANA timezone resolver directly into the Worker script.

| Template | Gzip-9 | Peak RAM | Local `workerd` throughput | Held / sealed accuracy (`minConfidence=0`) |
| --- | ---: | ---: | --- | --- |
| [`workers/forward/`](workers/forward/) (`Astra-CFPro-9MB`) | 9.40 MB | 35.5 MB | 0.71 ms p50 · 5,893–8,387 queries/s `/batch` | **91.47%** sealed Overture · **87.71%** held World · **72.59%** held Bing · **86.89%** held real · **6.84%** held FP (`0/400` companies, `0/300` SaaS junk) |
| [`workers/reverse/`](workers/reverse/) (`5mb` map) | 5.10 MB | 74.2 MB (incl. WASM) | 0.32 ms p50 · 203k points/s `/batch` | **99.7%** pop-weighted held accuracy · **99.1%** reverse edge suite |

See [`workers/README.md`](workers/README.md) for HTTP routes, binary restoration, and `wrangler deploy` instructions.

## Benchmarks

All results below are measured on frozen, untouched `--held` or `--sealed` splits (fixture hashes locked in [`bench/product-evals.sha256`](bench/product-evals.sha256)). A forward answer counts as correct within 25 km of the true place, or within the place's own extent if larger.

### Product suites (held)

| Suite | Scope | Result | Key breakdown |
| --- | --- | ---: | --- |
| [CRM real (`bench/crm-real.ts --held`)](bench/crm-real.ts) | 2,400 rows · 163 countries · 15 scripts | **94.04** | Clean structured **89.2%**, dirty structured **88.2%**, dirty free text **97.8%** (99.0% TZ), swapped columns **89.2%**, conflict FP **0.29%** (`1/350`), junk FP **0.00%** (`0/300`). Synthetic 5k [`crm-batch.ts`](bench/crm-batch.ts): **100%** (`4,250/4,250`), `0/750` FP. |
| [Precision–recall (`bench/precision-recall.ts --held`)](bench/precision-recall.ts) | 5,829 rows (places + GLEIF companies + SaaS junk + blanks) | **83.20% F1** | Real GLEIF company FP **0.25%** (`1/400`), SaaS/CRM junk FP **0.33%** (`1/300`), overall non-place FP **4.54%**, max recall at FP <= 2%: **73.53%** (`minConfidence=0.60`), `world-lookups` **81.8%**, `world-sights` **37.2%**. |
| [Mobile picker (`bench/picker-real.ts --held`)](bench/picker-real.ts) | 2,000 targets · 0 shared GeoNames IDs | **0.9345 MRR@5** | Dropped-space/diacritic **97.0%** top@1, QWERTY typos **92.3%** (`0.183 ms` p95), transpositions **88.7%**, short prefix **70.3%** (`95.8%` top@5), near-biased namesakes **99.5%**, radius filter **96.5%**, **0** radius/span/duplicate violations. |
| [Reverse edge (`bench/reverse-edge.ts --held`)](bench/reverse-edge.ts) | 3,000 points (coastal, antimeridian/polar, TZ borders, GPX) | **99.13%** | Coastal EXIF jitter **96.8%**, antimeridian/polar **99.8%**, GPX columnar parity **100%** (`2.33M pts/s`), timezone borders **100.0%**\* (`timezone.ts` **99.984%** across 237,941 GeoNames cities in 13.1 KB Brotli). |

\* *Transparency note:* Both [`packs/join/timezone.ts`](packs/join/timezone.ts) and the coastal settlement table in [`packs/join/reverse.ts`](packs/join/reverse.ts) are built deterministically from GeoNames `cities500.txt` (zero benchmark reads), so the `tz-borders` figure reflects full-GeoNames spatial coverage rather than geographically withheld settlements.

### Core forward, autocomplete, and abstention benchmarks (held / sealed)

| Benchmark | Split | Result |
| --- | --- | --- |
| Sealed Overture (38 countries, automatic) | `--sealed` | **96.7%** by address · **92.8%** by town |
| Sealed Overture (38 countries, country given) | `--sealed --given` | **98.2%** by address · **96.0%** by town |
| World addresses (`data/world/addresses-held.jsonl`) | held | **93.7%** clear (`4,874/5,200`) · **91.9%** all (`4,981/5,420`) |
| Bing place searches (`data/world/searches-held.jsonl`) | held | **81.5%** clear (`2,291/2,812`) · **81.6%** user-weighted |
| Real searches (`bench/outside.ts --held`) | held (7,979) | **92.4%** (`7,372/7,979`) · **96.1%** French address · **88.3%** sight/station |
| Autocomplete (`bench/autocomplete.ts --held`) | held (2,500) | **96.2%** full@1 · **97.5%** full@5 · **0.969 MRR@5** · **0/5,000** duplicates · **0** filter violations |
| Non-place abstention (`bench/abstention.ts --held`) | held (512 / 305) | **10.4%** non-places answered (`53/512`; **5.7%** first set) · **94.1%** places within 25 km (`94.9%` zero-overlap) |
| Reverse 5 MB map | held | **99.7%** pop-weighted accuracy · **0.008 ms p95** scalar · **1.02M pts/s** columnar batch |

On an earlier 500-query Bing comparison ([`bench/world/README.md`](bench/world/README.md)), `geocodelm` resolved **413/500** vs Photon **411/500** and Nominatim **422/500** (towns: `243` vs `235` vs `240`; sights/stations/addresses: `55` vs `76` vs `66`).

### Asset sizes and latency

Every country pack is under 1 MB Brotli. The 250 packs total ~45.2 MB Brotli (56.2 MB Brotli including router, sights, autocomplete, world fallback, and reverse map).

| First call (Chromium, 20 Mbit/s, gzip) | Download | Cold time |
| --- | --- | --- |
| Country named (NL / PT / US / JP) | 0.42 / 0.54 / 1.20 / 1.17 MB | 0.4–0.9 s |
| Country omitted, router confident (e.g. France) | 2.92 MB | 1.7 s |
| Country omitted, router unsure (3 packs) | 4.45 MB | 2.4 s |
| `suggest` (`suggest.bin`) | 669 KB gzip (613 KB Brotli) | once |
| `reverseGeocode` (5 MB map + names) | 5.06 MB (4.97 MB Brotli) | once |

## Limits

- **Locality precision.** Street addresses resolve to a town, district, or postcode centroid. Enable [Smart Hybrid](#smart-hybrid) for rooftop coordinates.
- **Bare postcodes without `country`.** Only 32% of bare postal codes resolve to the right country without a hint because digit sequences collide worldwide. Always pass `{ country }` for bare postcodes.
- **Adversarial non-place text.** While real company names (`0.25%`) and SaaS/CRM junk (`0.33%`) rarely trigger false positives, 10.4% of hard place-like non-place strings in `abstention.ts --held` still score above `0.2`. Raise `minConfidence` (for example `0.60` for `≤ 2%` overall FP) when geocoding noisy free text.
- **Long-tail sights and tiny villages.** Budget caps trim the smallest villages in CN, DE, FR, ID, IR, MX, PK, RU, TH, and US, and long-tail Wikivoyage sights (`37.2%` by bare name on `world-sights` held).
- **Cloudflare Workers Free.** Cold pack decompression takes 15–480 ms CPU, above the Free plan's 10 ms CPU limit. Use Cloudflare Workers Paid.

## Data and licences

The code is **MIT** licensed (`LICENSE`). Bundled geographic data carries upstream licences listed in `NOTICE`:

- **Place names:** [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — attribution required).
- **Sights and alternate names:** [Wikidata](https://www.wikidata.org/) and [QRank](https://qrank.toolforge.org/) (CC0).
- **Reverse-geocoding borders:** [Overture Maps Foundation](https://overturemaps.org/), including © OpenStreetMap contributors ([ODbL](https://opendatacommons.org/licenses/odbl/) — share-alike applies to derivative changes to border data).
- The abstention gate in [`packs/join/build/fit-abstention.ts`](packs/join/build/fit-abstention.ts) was fitted on Overture **tuning** addresses only; the 50,215 **sealed** addresses stayed untouched until scoring, and neither address set ships with the packages.

## Development

Tool versions are pinned in [`mise.toml`](mise.toml) (`bun@latest`, `just@latest`, `node@24`). Run `mise trust && mise install` on a fresh machine, then restore the gitignored build binaries from the `build-inputs` GitHub release (see [`AGENTS.md`](AGENTS.md#restoring-gitignored-build-inputs-on-a-fresh-clone)).

| Command | What it does |
| --- | --- |
| `just check` | Runs the full verification gate: frozen eval hashes, strict `tsc`, all test suites, `bun pm pack` consumer smoke tests, and offline ARM64 `workerd` Worker checks. |
| `just build` | Builds `packs/join/dist/` and the four publishable `@geocodelm/*` packages. |
| `just typecheck` | Runs strict TypeScript checks across the SDK, adapters, CLI, build/fit scripts, and site builder. |
| `just test` | Runs all SDK, timezone, autocomplete, reverse, compat, adapter, CLI, sights, and R2-sync tests. |
| `just smoke` | Packs all four `@geocodelm/*` tarballs with `bun pm pack` and tests them in Node, Bun, browser bundles, strict `tsc`, and `workerd`. |
| `just site` | Builds the demo and explainer into `data/page/site/`. |
| `just verify-workers` | Exercises both standalone Workers in offline 128 MiB `workerd`. |
| `just verify-memory` | Measures single and split Worker isolate memory in `workerd`. |
| `just eval-tuning` | Runs tuning-split product benchmarks. |

See [`AGENTS.md`](AGENTS.md) for architecture details, hard tarball/RAM budgets, and zero-leakage evaluation rules.
