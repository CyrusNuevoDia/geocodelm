# geocodelm

Geocode telemetry and photos, enrich CRM exports, or build a location picker without sending queries to a geocoding API. The local models resolve places down to a town, district, postcode or landmark. A street address can identify its locality, but the coordinates won't locate a particular building.

| Install | What you get |
| --- | --- |
| `@geocodelm/autocomplete` | A global index, a headless combobox and adapters for GeoJSON, MapLibre and Leaflet. |
| `@geocodelm/reverse` | An offline map for GPS points, EXIF photos, GPX tracks and GeoJSON. |
| `@geocodelm/forward` | A world model, structured and free-text lookup, batch CLI, map adapters and Google / Mapbox v6 compatibility. |
| `@geocodelm/data` | All 250 country packs and three separate sights files for offline use with forward. |

Node and Bun read bundled files locally. In browsers and Workers, serve or bind the assets as described [below](#hosting-assets). Every local result includes an offline IANA `timezone` such as `Asia/Tokyo`, or `null` if unknown. The resolver uses the country, region and nearby reference points, so check results near time zone boundaries.

## GPS points and photos

```ts
import * as reverse from "@geocodelm/reverse"
import { reverseExifPhoto, enrichGpxTrack, enrichGeoJson } from "@geocodelm/reverse/telemetry"

const tokyo = await reverse.reverseGeocode(35.6895, 139.6917)
console.log(tokyo?.name, tokyo?.timezone) // Tokyo Asia/Tokyo

const places = await reverse.reverseGeocodeBatch({
  lats: new Float64Array([48.8584, 35.6895]),
  lngs: new Float64Array([2.2945, 139.6917]),
})

// Pass JPEG bytes, GPX text or a GeoJSON Feature or FeatureCollection.
const photo = await reverseExifPhoto(reverse, jpegBytes)
const track = await enrichGpxTrack(reverse, gpxText)
const enriched = await enrichGeoJson(reverse, geojson)
```

Use `extractExifGps(jpegBytes)` from `./telemetry` for coordinates alone. `reverseExifPhoto` adds the place, and `enrichGpxTrack` returns the points plus a summary of stops, countries and time zones.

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

`geocodeBatch` looks up duplicate rows once and preserves input order. On a [5,000-row CRM export](bench/crm-batch.ts), the SDK and CLI processed **7,000–7,800 rows/s** and matched **98.6%** of the 4,250 valid rows. They returned no false positives on 500 junk rows (such as `Remote`) or 250 contradictory addresses.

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
import { suggest, preload } from "@geocodelm/autocomplete"
import { createLocationPicker } from "@geocodelm/autocomplete/combobox"

await preload()
const picker = createLocationPicker({ suggest }, {
  near: { lat: 39.8, lng: -89.65 },
  filter: { radiusKm: 50 },
})
picker.subscribe(() => console.log(picker.getState().items))
picker.setQuery("Springfield")
```

Both autocomplete and forward export a **2.3 KB** headless WAI-ARIA picker (minified and Brotli-compressed) at `./combobox`. Bind its input, listbox and option props to your elements and forward key events to `onKeyDown`. Warm global index searches measured **0.2 ms p95**.

`suggest("Tokoy")` handles the transposition and returns Tokyo first. Each result’s `highlights` contains half-open UTF-16 ranges into `name`, or an empty array when the spelling doesn't match. `near` biases ranking. Add `radiusKm` to exclude results beyond that great-circle distance, or use `bbox` for a rectangle.

The standalone picker searches one global index. For postcode suggestions or more local coverage, use `suggest` from forward with country packs and a `country` hint or `loadPacks: true`.

Both packages export `createMapLibreGeocoder` from `./maplibre`, `createLeafletGeocoder` from `./leaflet` and point converters from `./geojson`. The standalone adapters use prefix search for selections and return no reverse results. Use forward with the reverse peer for maps that need reverse lookup.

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

### Cloudflare Workers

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

A Worker can also use a `GEOCODELM` assets binding or URL. For worldwide traffic, bind `WORLD` to a second Worker running `@geocodelm/forward/world-worker` so the world model has its own memory budget. Use the exported raw HTTP assets for both Workers in this layout. The [local memory probe](bench/runtime/workerd-isolate-mem.ts) exercises both layouts.

## Benchmarks

A forward answer counts as right when it lands within 25 km of the true place, or within the place's own extent if larger.

### Forward accuracy (sealed addresses & public lists)

Measured on the frozen build of 24 December (before sights were added; tuning scores moved by ≤0.2 points after sights). Street addresses come from Overture Maps, which is excluded from all shipped files.

| Unseen searches | Country named | Not named |
| --- | ---: | ---: |
| Overture street addresses, mean of 37 countries | 98.0% | 96.2% |
| Same, counting each town once | 95.9% | 92.1% |
| Names, addresses, and postcodes (`packs/test`, 16,398) | 98.5% | 96.8% |

Selected countries on Overture street addresses (country named): Japan **100%**, Australia **99.6%**, France **99.6%**, Germany **98.3%**, Canada **97.9%**, USA **97.7%**, Mexico **95.6%**, Brazil **93.5%** (Brazil postcodes were later repaired; China, India, and the UK had no Overture addresses in this set).

### World test & public geocoder replay

The [world test](bench/world/README.md) evaluates typed addresses across 225 countries and territories plus Bing search place queries across 136 countries (nothing tuned on Bing misses). "By users" weights each country by its online population, so India and China carry the largest weight.

| Unseen searches (clear answers, with sights) | By users | Unweighted |
| --- | ---: | ---: |
| Addresses from 225 countries/territories, country named (5,200) | 90.7% | 95.5% |
| Same, country not named | 89.7% | 92.3% |
| Places in Bing searches from 136 countries (2,812) | 84.2% | 84.6% |

By category across all 2,897 Bing searches: **92.5%** countries (373), **90.5%** towns (1,603), **80.5%** regions (400), and **53.6%** sights, stations, and addresses (521).

On a paired 500-query slice of those clear Bing searches against public APIs:

| 500 Bing searches | geocodelm | Photon | Nominatim |
| --- | ---: | ---: | ---: |
| All (500) | 413 | 411 | 422 |
| Towns (267) | 243 | 235 | 240 |
| Sights, stations, addresses (99) | 55 | 76 | 66 |
| Regions (71) | 57 | 52 | 57 |
| Countries (63) | 58 | 48 | 59 |

The overall differences on these 500 queries were within sampling noise. The largest gap was on sights, stations and addresses.

### Autocomplete (held, 2,500 queries)

These are previously recorded **held** results from 28 December for the full SDK with country packs. The separate 2,500-query tuning split was used during development. Half and full measure recall after half the query and after the complete query. MRR@5 uses the full query.

| Group | n | half@1 | half@5 | full@1 | full@5 | MRR@5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 2,500 | 67.6% | 83.3% | 95.6% | 97.4% | 0.965 |
| Country towns | 920 | 87.8% | 99.0% | 98.2% | 100.0% | 0.991 |
| Global cities | 700 | 75.1% | 97.6% | 98.6% | 100.0% | 0.993 |
| Sights | 450 | 50.4% | 64.4% | 82.4% | 85.6% | 0.839 |
| Postcodes | 400 | 28.0% | 42.8% | 99.5% | 100.0% | 0.997 |
| Namesakes | 30 | 60.0% | 93.3% | 93.3% | 96.7% | 0.950 |
| Non-Latin | 414 | 69.3% | 76.1% | 87.7% | 89.9% | 0.888 |

There were no duplicates in 5,000 top-five lists, no filter violations across 200 queries and no API errors. Warm repeat latency was **0.422 ms p50 / 6.235 ms p95**.

### Abstention on non-place text (held, shipping `0.2` cutoff)

These previously recorded results have zero input overlap with tuning.

| Held split | Non-places answered (lower is better) | Real places within 25 km |
| --- | ---: | ---: |
| First set | 11 / 210 (5.2%, 95% CI 2.9–9.1%) | 111 / 114 (97.4%) |
| Added set | 27 / 302 (8.9%, 95% CI 6.2–12.7%) | 185 / 191 (96.9%) |
| Combined | 38 / 512 (7.4%, 95% CI 5.5–10.0%) | 296 / 305 (97.0%) |

Excluding the 13 GeoNames IDs that appear under different texts across splits, real-place recall is **284 / 292 (97.3%)**.

### Reverse geocoding (5 MB map)

Measured via `node bench/reverse.ts reverse/final2/5mb dev` and `node reverse/final2/test/batch.test.ts`:

- **Accuracy (headline by population):** **99.7%** (country 100.0%, region 100.0%, town 99.2%); **99.5%** by land area; **94.4%** near borders.
- **Latency:** **0.005 ms p50 / 0.012 ms p95** warm query (445 ms cold open).
- **Rural batch speed:** the spatial grid resolves 500 rural points in **1.40 ms median** via `reverseGeocodeBatch`, compared to **105.33 ms** for a linear scan (**~75× faster**).

### Downloads & latency

Every country pack is under 1,000,000 bytes compressed with brotli (250 packs total **45.2 MB brotli / 50.6 MB gzip**; all package assets together including router, sights, autocomplete, world fallback, and reverse map total **56.2 MB brotli / 62.2 MB gzip**). The following historical measurements used the unified workspace build with gzip support.

| First call (Chromium, 20 Mbit/s, gzip) | Download | Cold time |
| --- | ---: | ---: |
| Country named: Netherlands / Portugal / USA / Japan | 0.42 / 0.54 / 1.20 / 1.17 MB | 0.4–0.9 s |
| Country not named, router confident (e.g. France) | 2.92 MB | 1.7 s |
| Country not named, router unsure (3 packs) | 4.45 MB | 2.4 s |
| `suggest` (global `suggest.bin`) | 699 KB gzip (617 KB Brotli) | once |
| `reverseGeocode` (5 MB map + names) | 5.06 MB (4.97 MB br) | once |

Once loaded in Node, warm lookups take **3 ms median / 23 ms p95** for `geocode`, **0.422 ms / 6.235 ms** for `suggest`, and **0.005 ms / 0.012 ms** for `reverseGeocode`.

## Limits

- **Local precision.** Street addresses resolve to a town, district or postcode centroid. Enable hybrid escalation for individual house numbers.
- **Bare postcodes without `country`.** Only 32% of bare ZIP/postal codes resolve to the right country without a hint because the same digit sequences exist worldwide. Always pass `{ country }` for bare postcodes.
- **Non-place text is not zero-FP.** At the default `0.2` confidence threshold, 7.4% of held non-place strings still get an answer. Raise `minConfidence` when geocoding dirty free-text fields.
- **Smaller sights are absent.** Only the highest-ranked sights per country fit in the budget; `geocodelm` finds 31.6% of Wikivoyage guide sights by name alone (57.6% when paired with their town).
- **Large countries drop their smallest villages.** China, India, Indonesia, Mexico, Russia, and the US exceed 1 MB uncompressed with every settlement, so their tiniest villages are trimmed.
- **Neighbours sharing place names** remain the hardest routing case (e.g. Serbian addresses without a country drop from 95.3% to 75.3%). Most small countries also have sparse or no address test coverage.
- **Cloudflare Workers constraints.** Cold pack opens take 15–480 ms CPU (above the free-plan 10 ms limit), and mixed worldwide traffic without a country hint requires the split `env.WORLD` Worker to stay inside the 128 MB isolate cap.

## Data and licences

The code is **MIT** licensed (`LICENSE`). Bundled geographic data carries upstream licences listed in `NOTICE`:

- **Place names:** [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — attribution required.
- **Sights and alternate names:** [Wikidata](https://www.wikidata.org/) and [QRank](https://qrank.toolforge.org/), CC0.
- **Reverse-geocoding borders:** [Overture Maps Foundation](https://overturemaps.org/), including © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/) — share-alike applies to derivative changes to the border data.
- The [abstention gate](packs/join/build/fit-abstention.ts) was fitted in part on a sample of Overture **tuning** addresses. The 50,215 **sealed** addresses stayed untouched until scoring. Neither set of address records ships with the package.

## Repository layout

| Path | Contents |
| --- | --- |
| [`packs/`](packs/NOTES.md) | Country packs, router, sights, SDK, adapters (`combobox`, `telemetry`, `geojson`, `maplibre`, `leaflet`, `compat`), and CLI |
| `reverse/final2/` | Reverse-geocoding WASM engine and maps (5 MB in the reverse package) |
| `forward/final/` | Single-file worldwide fallback models (2 MB ships as fallback) |
| [`bench/`](bench/README.md) | Sealed address, world, autocomplete, abstention, reverse, and `workerd` memory benchmarks |
| `page/` | Interactive offline showcase |
| [`PLAN.md`](PLAN.md) | Engineering decision log |

To rebuild the private workspace SDK and the four publishable packages under `packs/join/dist/packages/` from compiled inputs:

```sh
node packs/join/build/build.ts
node packs/join/build/pack-smoke.ts
```
