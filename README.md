# geocodelm

Geocode GPS points from tracks and photos, enrich CRM exports, or build a location picker without sending queries to a geocoding API. The local models resolve places down to a town, district, postcode or landmark. A street address can identify its locality, but the coordinates won't locate a particular building.

| Install | What you get |
| --- | --- |
| `@geocodelm/autocomplete` | A global suggestion index with MapLibre and Leaflet adapters. |
| `@geocodelm/reverse` | An offline map for looking up localities and time zones from GPS coordinates. |
| `@geocodelm/forward` | A world model, structured and free-text lookup, batch CLI, map adapters and Google / Mapbox v6 compatibility. |
| `@geocodelm/data` | All 250 country packs and three separate sights files for offline use with forward. |

Node and Bun read bundled files locally. In browsers and Workers, serve or bind the assets as described [below](#hosting-assets). Every local result includes an offline IANA `timezone` such as `Asia/Tokyo`, or `null` if unknown. The resolver uses the country, region and nearby reference points, so check results near time zone boundaries.

## GPS points and photos

```ts
import { reverseGeocode, reverseGeocodeBatch } from "@geocodelm/reverse"

const tokyo = await reverseGeocode(35.6895, 139.6917)
console.log(tokyo?.name, tokyo?.timezone) // Tokyo Asia/Tokyo

const places = await reverseGeocodeBatch({
  lats: new Float64Array([48.8584, 35.6895]),
  lngs: new Float64Array([2.2945, 139.6917]),
})
```

For a photo, pass the latitude and longitude from `exifr.gps(file)` to `reverseGeocode`. GeoJSON stores coordinates as `[lng, lat]`, so swap them before calling `reverseGeocode(lat, lng)`.

The [telemetry benchmark](bench/reverse-telemetry.ts) measured **828,000 points/s** on warm 100,000-point batches with separate `Float64Array` columns. You can also pass interleaved latitude/longitude pairs in a `Float32Array` or `Float64Array`, or an array of `{ lat, lng }` objects. Results stay in input order. A point at sea can return `null`. The coordinates on a hit usually describe the locality centre, while the time zone uses the original point. For nearby landmarks, install reverse alongside forward and data, then call forward's `reverseGeocode` with `{ landmarks: "load" }`.

## CRM and ETL

```sh
npm install @geocodelm/forward @geocodelm/data
```

Forward automatically finds the data package in Node and Bun. Without it, the bundled world model and global index still cover major cities, regions and countries. Use the country packs for postcodes, smaller towns and sights.

```ts
import { geocode, candidates, geocodeBatch, type StructuredQuery } from "@geocodelm/forward"

const address: StructuredQuery = { city: "Springfield", region: "MI", country: "US" }
const hit = await geocode(address)
console.log(hit?.region, hit?.timezone, hit?.matchCode.region) // Michigan America/Detroit exact

await geocode("San Fransisco CA")
await candidates("Springfield", { country: "US", near: { lat: 39.8, lng: -89.6 }, limit: 5 })
await geocodeBatch([
  "Berlin", address,
  { query: { locality: "Paris", postcode: "75008" }, options: { country: "FR" } },
  { text: "75008", options: { country: "FR" } },
], { concurrency: 4 })
```

`geocode(string | StructuredQuery)` and `candidates` accept `street`, `city`, `locality`, `region`, `postcode` and `country`. Structured rows accept full country names, ISO-2 or ISO-3 codes and US ZIP+4 postcodes such as `94105-1234`. A conflicting region or postcode returns `null`, or `[]` from `candidates`. Structured candidates contain at most one validated hit. `matchCode` reports `exact`, `fuzzy`, `inferred` or `not_applicable` for each component and an edit count for the name.

`geocodeBatch` looks up duplicate rows once and preserves input order. On a [5,000-row CRM export](bench/crm-batch.ts), it matched **100%** of valid rows (4,250/4,250) and returned **0/750** false positives across 500 junk rows and 250 contradictory addresses. On the [2,400-row multi-country held CRM suite](bench/crm-real.ts) spanning 163 countries and 15 scripts, it scored **92.56** (**87.6%** clean structured, **86.6%** dirty structured, **97.8%** messy free text, **80.8%** swapped columns, **0.29%** conflict FP, **0.00%** junk FP).

Give bare postcodes a country hint and keep leading zeros by passing strings. The default confidence cutoff is 0.2, or 0.05 with a country hint. Set `minConfidence` to change it. The `country` option takes a two-letter code and includes Puerto Rico for the US. Use `countries: ["US"]` for a strict filter.

### Streaming CLI

Forward installs the `geocodelm` executable. Run it with `npx --no-install` from your project. The CLI detects structured CSV headers such as `city,state,postal_code,country` and falls back to `location` for free-text rows. It preserves the input columns and appends result fields, including `geocodelm_timezone` and, for forward lookups, `geocodelm_match`. JSONL adds a `geocodelm` object or `null`. Summaries go to stderr.

```sh
npx --no-install geocodelm batch contacts.csv > enriched.csv
npx --no-install geocodelm batch leads.jsonl --street-field=line1 --city-field=town \
  --region-field=state --postcode-field=zip --country-field=cc > enriched.jsonl
npx --no-install geocodelm batch customers.csv --column=address --country-column=cc

# Add @geocodelm/reverse to process latitude and longitude.
npx --no-install geocodelm batch photos.csv --reverse --lat-column=lat --lng-column=lng
```

Use `--field` for free-text JSONL. Supplying any street, city, region or postcode mapping switches that batch to structured lookup. A country column or field overrides `--country` per row.

## Location pickers and “near me”

```ts
import { useEffect, useState } from "react"
import { suggest, type Suggestion } from "@geocodelm/autocomplete"

function usePlaces(query: string, lat: number, lng: number, radiusKm = 50) {
  const [items, setItems] = useState<Suggestion[]>([])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const near = { lat, lng }
    suggest(query, { signal, near, radiusKm }).then(setItems).catch(error => {
      if (!signal.aborted) console.error(error)
    })
    return () => controller.abort()
  }, [query, lat, lng, radiusKm])
  return items
}
```

Pass your input value to `usePlaces(query, lat, lng)` and render the results in Radix, Base UI, cmdk or plain React. Use `item.id` as the key and `item.formatted` as the label. Warm global index searches measured **0.2 ms p95**.

`suggest("Tokoy")` handles the transposition and returns Tokyo first. Each result’s `highlights` contains half-open UTF-16 ranges into `name`, or an empty array when the spelling doesn't match. `near` biases ranking. Add `radiusKm` to exclude results beyond that great-circle distance, or use `bbox` for a rectangle.

Autocomplete searches one global index. For postcode suggestions or more local coverage, use `suggest` from forward with country packs and a `country` hint or `loadPacks: true`.

Both packages export `createMapLibreGeocoder` from `./maplibre` and `createLeafletGeocoder` from `./leaflet`. The standalone adapters use prefix search for selections and return no reverse results. Use forward with the reverse peer for maps that need reverse lookup.

## Google Geocoding and Mapbox Geocoding v6

Both adapters return local IDs and estimated viewports. Google `address` and Mapbox `forward` accept strings or structured queries. Reverse calls need `@geocodelm/reverse`.

| Adapter | What a local response tells you |
| --- | --- |
| Google Geocoding | `geometry.location_type` is `GEOMETRIC_CENTER` for sights and `APPROXIMATE` elsewhere. |
| Mapbox Geocoding v6 | Features include `properties.timezone` and omit address accuracy. Reverse takes longitude first. |

Use Smart Hybrid when a workflow needs rooftop precision. Only escalated responses carry provider IDs.

```ts
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"

const google = createGoogleCompat()
const { status, results } = await google.geocode({
  address: "Paris", componentRestrictions: { country: "FR", postalCode: "75008" },
})
await google.geocode({ location: { lat: 48.8584, lng: 2.2945 } })

const mapbox = createMapboxCompat()
const { features } = await mapbox.forward("San Francisco", { country: "US", limit: 3 })
await mapbox.reverse(2.2945, 48.8584) // longitude first
```

Both adapters enforce strict country lists. Google `bounds` biases ranking toward the center, while Mapbox `bbox` excludes results outside the box. Google postal restrictions require a matching normalized code or a matching postcode in the same country within 25 km. That proximity check can confirm a town, but can't prove which side of a postal boundary a house sits on.

### Smart Hybrid

Pass `{ hybrid }` as the second argument to either factory to opt into remote lookups. In `"auto"` mode, `needsRooftop(text)` sends numbered streets such as “10 Downing Street, London” directly to the provider. Other queries try local data first. Misses and forward matches below `minConfidence` escalate. Reverse lookups escalate only on a miss.

```ts
// Server-side example. Keep provider keys out of browser bundles.
const hybridGoogle = createGoogleCompat(undefined, {
  hybrid: { apiKey: process.env.GOOGLE_MAPS_API_KEY, cacheEscalations: false },
})
await hybridGoogle.geocode({ address: "San Francisco, CA" })
await hybridGoogle.geocode({ address: "1600 Amphitheatre Pkwy, Mountain View, CA" })
console.log(hybridGoogle.stats())
```

Use `mode: "low-confidence"` to try local data even for street addresses, or `mode: "never"` to disable escalation. Supply `apiKey` with optional `fetch` and `endpoint`, or provide `escalate(request)` for a proxy. The hook receives the Google request or Mapbox `{ query, options }` / `{ lng, lat, options }` and returns the provider's JSON response. Without a hook, key or endpoint, lookups stay local.

By default each client caches up to 10,000 escalated responses in memory. **Set `cacheEscalations: false` for restricted data**, including [temporary Mapbox results](https://docs.mapbox.com/api/search/geocoding/#storing-geocoding-results) and [standard Google Geocoding responses](https://developers.google.com/maps/documentation/geocoding/policies). Only cache responses you have permission to store.

`stats()` counts local hits, successful remote calls and escalation cache hits. `estimatedSavingsUSD` assumes $0.005 per avoided call, so three local hits and one cache hit save an estimated $0.02. Your address mix, confidence cutoff and pricing determine the actual savings.

On an earlier country-hinted Node replay, both adapters answered **185 of 200 queries locally (92.5%)** and escalated 15. Warm local latency was **0.68 ms median / 22.62 ms p95** for Google and **0.62 ms / 23.11 ms** for Mapbox. The replay evenly sampled 180 world lookups and 20 addresses from the tuning sets, with a mock provider and escalation caching disabled. This measures routing, not correctness. Cold pack loads and remote latency are excluded.

## Hosting assets

The scoped packages ship their data as Brotli streams alongside any required WASM modules. To host the full dataset on a CDN or a public R2 bucket, copy the contents of `packs/join/dist/files` under a versioned prefix. Keep `br/` and `wasm/` in the paths. In the default opaque mode, serve Brotli bytes without a `Content-Encoding` header so the SDK decompresses them exactly once.

```ts
import { createGeocoder } from "@geocodelm/forward"

const sdk = createGeocoder({
  baseUrl: "https://assets.example.com/geocodelm/v1/",
  cache: "persistent",
})
await sdk.geocode("Tokyo")
```

For browsers without Brotli streams, run `node packs/join/build/cdn-export.ts packs/join/dist public/geocodelm-v1` in the repository. Serve the exported directory and set `transport: "http"`. The SDK requests plain `.bin` paths. A CDN can select the exported `.br` or `.gz` variant by `Accept-Encoding` and return the matching `Content-Encoding` and `Vary: Accept-Encoding`. Direct R2 bindings in HTTP mode need the raw objects.

### Cloudflare Workers and R2

The `@geocodelm/forward` tarball is **4.94 MB** and contains no WASM. Its [2 MB world engine](forward/ribbon-2mb/) reads ribbon filters directly from the model buffer and uses **9.8 MB** of memory. In the [local workerd benchmark](bench/runtime/workerd-isolate-mem.ts), a single Worker peaked at **69.0 MB** across 150 worldwide queries from 37 countries, within the 128 MiB isolate limit.

Bind the bucket as `GEOCODELM_R2` to use it automatically from the forward and reverse Worker entries. With the files at the bucket root, the default client needs no configuration. For versioned keys, pass a prefix.

```ts
import { createGeocoder } from "@geocodelm/forward"

const sdk = createGeocoder({ r2Prefix: "geocodelm/v1" })
export default {
  async fetch(request) {
    const query = new URL(request.url).searchParams.get("q") ?? ""
    return Response.json(await sdk.geocode(query))
  },
}
```

To use a different binding, pass `createGeocoder({ r2: env.MY_BUCKET })`. An explicit `r2` takes precedence over `baseUrl`. Either disables automatic binding selection. With neither configured, Node and Bun look for `@geocodelm/data`. Set `fallback: "none"` to disable the world model. The forward SDK shares in-flight loads and evicts decoded assets by least recent use within `cacheBytes`. Persistent caching uses the Web Cache API when available and falls back to memory if storage is unavailable. No writable home directory is required.

A Worker can also use a `GEOCODELM` assets binding or URL. To give the world model its own memory budget, optionally bind `env.WORLD` to a second Worker running `@geocodelm/forward/world-worker`. Use the exported raw HTTP assets for both Workers in that layout.

### Standalone zero-R2 Cloudflare Workers

On Cloudflare Workers Paid, each standalone Worker bundles its model and the offline time zone resolver from [`timezone.ts`](packs/join/timezone.ts). Neither needs R2 or a network lookup.

| Worker | Gzip | Peak RAM | [Reference benchmark](workers/README.md#local-verification) |
| --- | ---: | ---: | --- |
| [Forward](workers/forward/) · Astra-CFPro-9MB | 9.40 MB | 34.8 MB | Unfiltered (`minConfidence=0`), 87.36% on sealed Overture, 87.34% on held World and 72.49% on held Bing |
| [Reverse](workers/reverse/) · 5 MB map | 5.10 MB | 69.9 MB including WASM | 99.7% held accuracy, 218k points/s over HTTP `/batch` |

The deployed forward Worker defaults to `minConfidence=0.2`. At that cutoff it scored **84.34%** on held World and **63.00%** on held Bing.

[Restore the binaries](workers/README.md) on a fresh clone, then deploy either Worker from the repository root.

```sh
(cd workers/forward && wrangler deploy)
(cd workers/reverse && wrangler deploy)
```

## Benchmarks

A forward answer counts as right when it lands within 25 km of the true place, or within the place's own extent if larger.

### Forward accuracy

These results come from frozen test sets for `packs/join/dist`. The sealed Overture results average across 37 countries. Counting each town once gives small towns the same weight as towns with many addresses.

| Sealed Overture | Country given | Automatic |
| --- | ---: | ---: |
| By address | 98.2% | 96.5% |
| By town | 96.0% | 92.5% |

The clear subset of the [World test](bench/world/README.md) excludes addresses with uncertain reference locations.

| Held queries | Correct | Accuracy |
| --- | ---: | ---: |
| World addresses, clear | 4,869/5,200 | 93.6% |
| World addresses, all | 4,976/5,420 | 91.8% |
| Bing place searches (`data/world/searches-held.jsonl`), clear | 2,286/2,812 | 81.3% |
| Bing place searches, all | 2,303/2,897 | 79.5% |
| Real searches (`bench/outside.ts --held`) | 7,396/7,979 | 92.7% |

Weighting each country by its number of internet users gives **81.6%** accuracy on the Bing searches (clear subset).

An [earlier comparison](bench/world/README.md) replayed the same 500 Bing searches against three geocoders.

| 500 Bing searches | geocodelm | Photon | Nominatim |
| --- | ---: | ---: | ---: |
| All (500) | 413 | 411 | 422 |
| Towns (267) | 243 | 235 | 240 |
| Sights, stations, addresses (99) | 55 | 76 | 66 |
| Regions (71) | 57 | 52 | 57 |
| Countries (63) | 58 | 48 | 59 |

The overall differences on these 500 queries were within sampling noise. The largest gap was on sights, stations and addresses.

### Autocomplete (held, 2,500 queries)

With the full query, the correct result ranked first **96.0%** of the time and appeared in the top five **97.5%** of the time. Mean reciprocal rank at five was **0.968**. Across half and full queries, **0/5,000** top-five lists contained duplicates. On the [2,000-query held mobile picker suite](bench/picker-real.ts), it scored **0.925 MRR@5** (**96.3%** dropped-space/diacritic top@1, **91.3%** QWERTY typos, **87.0%** transpositions, **99.5%** near-biased namesakes, **0** radius/highlight/duplicate violations).

### Abstention on non-place text

At the default `0.2` confidence cutoff, the SDK answered **10.9%** of held non-places (95% CI **8.5–13.9%**; **5.2%** on the first set) and located **94.4%** of real places within 25 km (**96.5%** on the first set). On the [5,829-row unified precision–recall held suite](bench/precision-recall.ts), real GLEIF company-name false positives fell to **0.25%** (`1/400`), SaaS/CRM junk to **0.00%** (`0/300`), and overall non-place FP to **4.70%** (`Unified F1 @ 0.2`: **82.50%**).

| Held split | Non-places answered | Real places within 25 km |
| --- | ---: | ---: |
| First | 11/210 (5.2%) | 112/114 (98.2%) |
| Added | 43/302 (14.2%) | 178/191 (93.2%) |
| Combined | 54/512 (10.5%) | 290/305 (95.1%) |

### Reverse geocoding (5 MB map)

The 5 MB map scored **99.7%** population-weighted accuracy on held points. Warm lookups took **0.008 ms p95**. Passing latitude and longitude as separate columns to `reverseGeocodeBatch` processed **1.02 million points/s**.

### Downloads & latency

Every country pack is under 1,000,000 bytes with Brotli. In an earlier workspace build, the 250 packs totaled **45.2 MB Brotli / 50.6 MB gzip**. Including the router, sights, autocomplete, world fallback and reverse map brought the total to **56.2 MB Brotli / 62.2 MB gzip**.

| First call (Chromium, 20 Mbit/s, gzip) | Download | Cold time |
| --- | ---: | ---: |
| Country named: Netherlands / Portugal / USA / Japan | 0.42 / 0.54 / 1.20 / 1.17 MB | 0.4–0.9 s |
| Country not named, router confident (e.g. France) | 2.92 MB | 1.7 s |
| Country not named, router unsure (3 packs) | 4.45 MB | 2.4 s |
| `suggest` (global `suggest.bin`) | 699 KB gzip (617 KB Brotli) | once |
| `reverseGeocode` (5 MB map + names) | 5.06 MB (4.97 MB br) | once |

In Node, that build took **3 ms median / 23 ms p95** for warm `geocode` calls and **0.422 ms / 6.235 ms** for `suggest`.

## Limits

- **Local precision.** Street addresses resolve to a town, district or postcode centroid. Enable hybrid escalation for individual house numbers.
- **Bare postcodes without `country`.** Only 32% of bare ZIP/postal codes resolve to the right country without a hint because the same digit sequences exist worldwide. Always pass `{ country }` for bare postcodes.
- **Non-place text.** At the default `0.2` confidence threshold, 10.5% of held non-place strings (5.2% on the first set) still get an answer. Raise `minConfidence` when geocoding dirty free-text fields.
- **Smaller sights are absent.** Only the highest-ranked sights per country fit in the budget; `geocodelm` finds 31.6% of Wikivoyage guide sights by name alone (57.6% when paired with their town).
- **Large countries drop their smallest villages.** China, India, Indonesia, Mexico, Russia, and the US exceed 1 MB uncompressed with every settlement, so their tiniest villages are trimmed.
- **Neighbours sharing place names** remain the hardest routing case (e.g. Serbian addresses without a country drop from 95.3% to 75.3%). Most small countries also have sparse or no address test coverage.
- **Cloudflare Workers.** Cold pack opens took 15–480 ms of CPU time, above the free plan’s 10 ms limit. Mixed worldwide traffic fit in a single 128 MiB isolate, so splitting out `env.WORLD` is optional.

## Data and licences

The code is **MIT** licensed (`LICENSE`). Bundled geographic data carries upstream licences listed in `NOTICE`:

- **Place names:** [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — attribution required.
- **Sights and alternate names:** [Wikidata](https://www.wikidata.org/) and [QRank](https://qrank.toolforge.org/), CC0.
- **Reverse-geocoding borders:** [Overture Maps Foundation](https://overturemaps.org/), including © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/) — share-alike applies to derivative changes to the border data.
- The [abstention gate](packs/join/build/fit-abstention.ts) was fitted in part on a sample of Overture **tuning** addresses. The 50,215 **sealed** addresses stayed untouched until scoring. Neither set of address records ships with the package.

## Repository layout

| Directory | Contents |
| --- | --- |
| [`packs/`](packs/) | Country packs, router, sights, SDK, adapters and CLI |
| [`forward/`](forward/) | 2 MB Ribbon fallback for the SDK and 9.4 MB standalone model for Cloudflare Workers Paid |
| [`reverse/`](reverse/NOTES.md) | Reverse engine, map builds and batch tests. The SDK uses the 5 MB map and the demo uses 2 MB. |
| [`workers/`](workers/README.md) | Standalone forward and reverse Cloudflare Workers |
| [`page/`](page/) | Interactive demo and offline preview |
| [`bench/`](bench/README.md) | Scorers, frozen dataset hashes and runtime benchmarks |

Use Node 24 and Bun from [`mise.toml`](mise.toml). The build needs the compiled models, packs and GeoNames inputs, which live outside Git.

| Command | What it does |
| --- | --- |
| `npm run build` | Builds the SDK and four publishable packages under `packs/join/dist/`. |
| `npm test` | Runs the SDK, adapter, CLI and workflow tests. |
| `npm run smoke` | Packs and tests the packages as a consumer would install them. |
| `npm run site` | Builds the demo in `data/page/site/`. |
| `npm run verify:workers` | Exercises both standalone Workers in local workerd. |
| `npm run verify:memory` | Measures SDK isolate memory in workerd. |
