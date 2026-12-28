# geocodelm

`geocodelm` runs forward geocoding, autocomplete, and reverse geocoding locally in a browser, Node, or Cloudflare Workers with no external API or key. It resolves countries, regions, towns, districts, postcodes, and well-known sights — not street-level building numbers.

The dataset splits into 250 country packs of at most 1 MB brotli each (plus separate 0.5 MB sight packs for the US, India, and Russia), a 995 KB country router, a 598 KB global autocomplete index, and a 5 MB reverse-geocoding map. Each call downloads only the files it needs, coalesces concurrent fetches, and retries failed loads on the next request.

## Quickstart

```ts
import {
  geocode, candidates, suggest, geocodeBatch,
  reverseGeocode, reverseGeocodeBatch, createGeocoder, preload,
} from "geocodelm"

await preload({ auto: true }) // warm the local country pack from timezone/locale
await geocode("San Fransisco CA")
// { id, name: "San Francisco", formatted: "San Francisco, California, United States", region: "California", country: "US", kind: "town", lat: 37.77, lng: -122.4139, confidence: 0.99, viewport: [...] }

await geocode("75008", { country: "FR" })                             // always pass country for bare postcodes
await candidates("Springfield", { country: "US", near: { lat: 39.8, lng: -89.6 }, limit: 5 })
await suggest("San Fr", { limit: 5 })                                 // fast prefix autocomplete
await geocodeBatch(["Berlin", "東京", { text: "75008", options: { country: "FR" } }], { concurrency: 4 })
await reverseGeocode(48.8584, 2.2945, { landmarks: "load" })          // Paris + Eiffel Tower
await reverseGeocodeBatch([{ lat: 48.8584, lng: 2.2945 }, { lat: 35.6595, lng: 139.7005 }])

const custom = createGeocoder({ baseUrl: "https://cdn.example.com/geocodelm", transport: "http", cache: "persistent" })
```

`geocode` returns `null` when confidence falls below `0.2` (or `0.05` when `country` is given); pass `minConfidence` to tighten or relax it. `reverseGeocode` returns `null` at sea. Pass `country` or `countries` whenever you know the country: it skips loading the router, cuts downloads, improves accuracy, and is the only reliable way to resolve bare postcodes.

## Drop-in integrations

All adapters are zero-dependency subpath exports that lazily load the default `geocodelm` instance unless you pass your own `createGeocoder(...)` instance or config.

### MapLibre GL JS (`geocodelm/maplibre`)

Implements the `@maplibre/maplibre-gl-geocoder` API (`forwardGeocode`, `getSuggestions`, `searchByPlaceId`, `reverseGeocode`) returning Carmen GeoJSON features.

```ts
import MaplibreGeocoder from "@maplibre/maplibre-gl-geocoder"
import { createMapLibreGeocoder } from "geocodelm/maplibre"

const geocoder = new MaplibreGeocoder(createMapLibreGeocoder(undefined, { country: "US" }), {
  maplibregl,
  showResultsWhileTyping: true,
})
map.addControl(geocoder)
```

### Leaflet (`geocodelm/leaflet`)

Compatible with `leaflet-control-geocoder` (`geocode`, `suggest`, `reverse`). Pass `L` to receive native `L.LatLng` and `L.LatLngBounds`, or omit it for plain `{ lat, lng }` objects.

```ts
import L from "leaflet"
import { createLeafletGeocoder } from "geocodelm/leaflet"

const geocoder = createLeafletGeocoder(L, undefined, { language: "en" })
L.Control.geocoder({ geocoder }).addTo(map)
```

### GeoJSON (`geocodelm/geojson`)

Converts `Place`, `Suggestion`, and `Nearby` objects into RFC 7946 `Point` features with `bbox` copied from `viewport`.

```ts
import { candidates, reverseGeocode } from "geocodelm"
import { placesToFeatureCollection, nearbyToFeature } from "geocodelm/geojson"

const fc = placesToFeatureCollection(await candidates("Springfield", { country: "US" }))
const point = nearbyToFeature((await reverseGeocode(48.8584, 2.2945))!)
```

### Migrating from Google Geocoding, Mapbox v6, or Photon (`geocodelm/compat`)

If your app already parses Google Geocoding, Mapbox Geocoding v6, or Photon responses, `geocodelm/compat` wraps `geocodelm` in matching request and response shapes so you can swap providers before refactoring downstream code. Because `geocodelm` does not do rooftop interpolation, the Google shim reports `"GEOMETRIC_CENTER"` for sights and `"APPROXIMATE"` for places and postcodes (never `"ROOFTOP"`), and the Mapbox shim reports `"point"` or `"approximate"`.

```ts
import { createGoogleCompat, createMapboxCompat, createPhotonCompat } from "geocodelm/compat"

// Google Maps Geocoding shape ({ status: "OK" | "ZERO_RESULTS", results: [...] })
const google = createGoogleCompat()
const g = await google.geocode({ address: "Springfield", componentRestrictions: { country: "US" } })
const gRev = await google.geocode({ location: { lat: 48.8584, lng: 2.2945 } })

// Mapbox Geocoding v6 shape (FeatureCollection with properties.mapbox_id, feature_type, context)
const mapbox = createMapboxCompat()
const mb = await mapbox.forward("San Francisco", { country: "US", limit: 3 })
const mbRev = await mapbox.reverse(2.2945, 48.8584) // note Mapbox (lng, lat) order

// Photon GeoJSON shape (FeatureCollection with properties.osm_type, city, state, countrycode, extent)
const photon = createPhotonCompat()
const ph = await photon.search("Eiffel Tower", { layer: "poi" })
const phRev = await photon.reverse(48.8584, 2.2945) // note Photon (lat, lon) order
```

### CLI (`npx geocodelm`)

The package ships a Node CLI for single lookups, autocomplete, reverse geocoding, package inspection, and streaming CSV or JSONL batch enrichment.

```sh
npx geocodelm "San Fransisco CA" --json
npx geocodelm suggest "San Fr" --country=US
npx geocodelm reverse 48.8584 2.2945 --landmarks=load
npx geocodelm inspect --json

# Stream CSV or JSONL from file or stdin (writes enriched rows to stdout)
npx geocodelm batch cities.csv --column=city --country-column=country > enriched.csv
printf '{"query":"Eiffel Tower"}\n{"query":"75008","country":"FR"}\n' | npx geocodelm batch --country-field=country
printf '{"lat":48.8584,"lng":2.2945}\n' | npx geocodelm batch --reverse
```

## Cloudflare Workers

Country packs are too large to inline in a Worker bundle, so the Worker entry (`exports["."].workerd`) reads them from an `assets` binding or URL configured in `GEOCODELM`. Both layouts below were verified in `workerd` (`2026-12-17`, V8 `16.0.141.12`); neither has been deployed to production Cloudflare yet.

### Single Worker (country-scoped or low-churn traffic)

Use a single Worker when your queries name a country or cover a bounded set of regions. In `workerd`, the mixed 11-request API trace (forward, suggest, reverse, batch) peaked at **63.0 MB** and 12 named countries peaked at **38.0 MB** — well below Cloudflare's 128 MB isolate cap.

```jsonc
// wrangler.jsonc
{
  "name": "my-geocoder",
  "main": "src/index.ts",
  "compatibility_date": "2026-01-01",
  "assets": {
    "directory": "./node_modules/geocodelm/files",
    "binding": "GEOCODELM"
  }
}
```

### Split Worker (mixed worldwide traffic without a country hint)

A single Worker handling unhinted queries across dozens of countries hits **180.3 MB** in `workerd` because the 2 MB world fallback model retains ~72 MB alongside country packs and V8 GC lag. For mixed worldwide traffic, bind `env.WORLD` to a separate Worker running `geocodelm/world-worker`. When `env.WORLD` is present, the main Worker switches to zero-byte shared pack retention and offloads world fallback lookups over a service binding, keeping both isolates below 128 MB (**84.6–101.9 MB** main peak across runs and **87.8–91.4 MB** `WORLD` peak on 150 worldwide addresses across 37 countries; calling the world model on every address peaked at **93.3–94.3 MB**).

```jsonc
// wrangler.jsonc (main API Worker)
{
  "name": "my-geocoder",
  "main": "src/index.ts",
  "compatibility_date": "2026-01-01",
  "assets": {
    "directory": "./node_modules/geocodelm/files",
    "binding": "GEOCODELM"
  },
  "services": [
    { "binding": "WORLD", "service": "geocodelm-world" }
  ]
}
```

```jsonc
// wrangler.world.jsonc (companion world-fallback Worker)
{
  "name": "geocodelm-world",
  "main": "./node_modules/geocodelm/world-worker.js",
  "compatibility_date": "2026-01-01",
  "assets": {
    "directory": "./node_modules/geocodelm/files",
    "binding": "GEOCODELM"
  }
}
```

Opening a country pack takes **15 to 480 ms of CPU** depending on pack size, which exceeds Cloudflare's 10 ms free-plan CPU limit; plan for a paid Workers tier.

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

The overall gaps to Nominatim (p = 0.38) and Photon (p = 0.93) are within sampling noise, while Photon leads on sights (p = 0.003). On 1,393 older real held searches (many French), `geocodelm` got **1,302** right against Photon's **1,198** and Nominatim's **1,015**.

### Autocomplete (held, 2,500 queries)

Measured on the current build via `node bench/autocomplete.ts packs/join/dist --held`.

| Group | n | half@1 | half@5 | full@1 | full@5 | MRR@5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 2,500 | 62.9% | 80.3% | 94.2% | 95.8% | 0.950 |
| Country towns | 920 | 85.1% | 97.8% | 96.5% | 98.5% | 0.975 |
| Global cities | 700 | 69.0% | 97.7% | 98.6% | 100.0% | 0.993 |
| Sights | 450 | 40.2% | 50.9% | 78.2% | 79.8% | 0.789 |
| Postcodes | 400 | 28.0% | 42.8% | 99.5% | 100.0% | 0.997 |
| Namesakes | 30 | 46.7% | 80.0% | 93.3% | 96.7% | 0.950 |
| Non-Latin | 414 | 62.8% | 65.9% | 85.5% | 86.7% | 0.861 |

Duplicates in top 5: **0 / 5,000 (0.0%)**. Filter compliance (`countries`, `bbox`, `kinds`): **0 violations across 200 queries**. Warm repeat latency: **0.25 ms p50 / 2.73 ms p95**.

### Abstention on non-place text (held, shipping `0.2` cutoff)

Measured on the current build via `node bench/abstention.ts packs/join/dist --held` (zero input overlap with tuning).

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

Every country pack is under 1,000,000 bytes compressed with brotli (250 packs total **45.2 MB brotli / 50.6 MB gzip**; all package assets together including router, sights, autocomplete, world fallback, and reverse map total **56.2 MB brotli / 62.2 MB gzip**). Browsers cannot unpack brotli from JavaScript streams, so they fetch gzip (where the 14 largest packs sit between 1.00 and 1.14 MB).

| First call (Chromium, 20 Mbit/s, gzip) | Download | Cold time |
| --- | ---: | ---: |
| Country named: Netherlands / Portugal / USA / Japan | 0.42 / 0.54 / 1.20 / 1.17 MB | 0.4–0.9 s |
| Country not named, router confident (e.g. France) | 2.92 MB | 1.7 s |
| Country not named, router unsure (3 packs) | 4.45 MB | 2.4 s |
| `suggest` (global `suggest.bin`) | 0.67 MB (0.60 MB br) | once |
| `reverseGeocode` (5 MB map + names) | 5.06 MB (4.97 MB br) | once |

Once loaded in Node, warm lookups take **3 ms median / 23 ms p95** for `geocode`, **0.25 ms / 2.73 ms** for `suggest`, and **0.005 ms / 0.012 ms** for `reverseGeocode`.

## Limits

- **No rooftop or building-number geocoding.** Street addresses resolve to their town, district, or postcode centroid, never to an individual house number.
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
- Overture address data was used for evaluation only and is not included in the shipped files.

## Repository layout

| Path | Contents |
| --- | --- |
| [`packs/`](packs/NOTES.md) | Country packs, router, sights, SDK, adapters (`geojson`, `maplibre`, `leaflet`, `compat`), and CLI |
| `reverse/final2/` | Reverse-geocoding WASM engine and maps (5 MB ships by default) |
| `forward/final/` | Single-file worldwide fallback models (2 MB ships as fallback) |
| [`bench/`](bench/README.md) | Sealed address, world, autocomplete, abstention, reverse, and `workerd` memory benchmarks |
| `page/` | Interactive offline showcase |
| [`PLAN.md`](PLAN.md) | Engineering decision log |

To rebuild the full package from the compiled packs on Modal:

```sh
cloud/run cpu=16 memory=32 minutes=4 -- node packs/join/build/build.ts
```
