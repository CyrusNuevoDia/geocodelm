# Launch site and standalone Workers

On a fresh checkout, run `bash scripts/restore-inputs.sh pages` to download the SDK and [web-assets-v2.tar.gz](https://github.com/CyrusNuevoDia/geocodelm/releases/download/build-inputs/web-assets-v2.tar.gz). The archive contains the landscape, film and social preview. `just restore-inputs` also restores these files. Git ignores all three. The restore script keeps existing files, so move an older `apps/web/launch.mp4` aside before refreshing the film.

Run [the site](web/) locally with `just site` followed by `node apps/web/serve.ts`. The site builds into `datasets/page/site/`. Run `node apps/web/look.mjs datasets/page/shots` to check its browser and offline behavior.

The [landing page](web/index.html) plays the film inline with sound muted. With reduced motion enabled, the player waits for the visitor to press play. The demo imports forward and reverse directly. Pages unpacks the exact npm versions in the workspace manifests. Local builds use the release candidates in each workspace’s `dist/` directory. Only the film renderer needs the private offline bundle in `datasets/page/film/`. The homepage and [the explainer](web/how-it-works.html) use [Pip](web/mascot.svg). The landing page loads [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) from Google Fonts.

The [homepage](web/index.html) plots [saved benchmark counts](web/benchmarks.js) without fetching any map ranges. Lead with the public HTTPS replay and full R2 inventory, then show the local server comparison separately. The composite chart gives text and GPS equal weight for both accuracy and p95 response time. Keep the same-map replay separate from archived results and check both query directions when refreshing the counts. The browser checks compare the table values with the [composite](../evals/streets/composite.svg) and [directional](../evals/streets/directions.svg) charts in the README. Update the points and labels together. The browser widget fetches map ranges from R2. Use a mapped address and its exact coordinates to check both directions.

## Launch film

[The 24-second film](https://cyrusnuevodia.github.io/geocodelm/launch.mp4) shows how to avoid per-lookup geocoding fees by running the SDK locally or on a Cloudflare Worker. The [renderer](web/render-film.mjs) loads the reverse map and country data, disconnects Chromium, then runs the SDK to identify Paris from photo coordinates, fill three CRM time zones and find coordinates for Banff. It checks each result and fails on any offline request. The [artwork](web/film.html), contacts and Google Maps request counter illustrate the examples. The renderer never calls Google Maps.

After `just site`, use the same Playwright and Chromium installation as the browser checks. Rendering the MP4 also needs FFmpeg with libx264.

```sh
node apps/web/render-film.mjs --preview
node apps/web/render-film.mjs
```

Review the stills and `film.mp4` in `datasets/launch/` before replacing `apps/web/launch.mp4`. The default render copies the soundtrack from the restored film. Pass a 24-second WAV as the first argument to use a different score. The page build copies the approved film and [social preview](https://cyrusnuevodia.github.io/geocodelm/share.png) without rerendering.

## One Worker for addresses and GPS

[worker-geocoder](worker-geocoder/) imports the workspace versions of `@geocodelm/forward` and `@geocodelm/reverse`. Run these commands from the repo root after restoring inputs.

```sh
just build
cd apps/worker-geocoder
bunx wrangler dev
```

Try [an address](http://localhost:8787/geocode?q=10%20Downing%20Street%2C%20London) or [a point](http://localhost:8787/reverse?lat=51.5034937&lng=-0.1276938). Both return the SDK JSON result, including `null` for a miss. The Worker sees the query. Only map keys and byte ranges go to the public R2 hostname.

Wrangler copies the installed compressed place models into a static assets binding named `GEOCODELM_FALLBACK`. The Worker loads them only for place queries, batches or a failed map request. Setting `GEOCODELM`, `GEOCODELM_R2` or `WORLD` instead selects private place data and disables public address requests. No R2 credentials are needed for this example.

To [measure the bundle in local workerd](../evals/streets/RESULTS.md#memory-with-the-javascript-packages), run `bunx wrangler deploy --dry-run --outdir ../../datasets/worker-geocoder` in that same directory. The dry run creates local files only.

## Standalone geocoding Workers

Both Workers bundle their model and offline IANA timezone resolver. Neither needs a storage binding, Node compatibility or a network lookup.

On a fresh clone, run [`just restore-inputs`](../README.md#development) from the repository root to download the model binaries.

To rebuild them locally, copy the [forward model](../models/world/cf-pro-9mb/) from `models/world/cf-pro-9mb/dist/model.bin` to `apps/worker-forward/dist/`. For [reverse geocoding](../models/reverse/NOTES.md#rebuild), copy `map.bin`, `names.bin` and `map.wasm` from `models/reverse/5mb/dist/` to `apps/worker-reverse/`.

Deploy either Worker from the repository root with an authenticated Wrangler CLI.

```sh
(cd apps/worker-forward && wrangler deploy)
(cd apps/worker-reverse && wrangler deploy)
```

### HTTP API

Both Workers serve `GET /health`, accept `/` as an alias for the single lookup, and return JSON. Batches preserve input order in `{"results":[...]}`. CORS allows any origin and `Content-Type`. Preflight returns 204. Invalid input, unknown paths and unsupported methods return 400, 404 and 405 with an `error` string.

| Worker | Single lookup | POST /batch JSON |
| --- | --- | --- |
| Forward | `GET /geocode?q=Paris%2C%20France&minConfidence=0.2` | `{"queries":["Paris","東京"],"minConfidence":0.2}` |
| Reverse | `GET /reverse?lat=48.8584&lng=2.2945&lang=es` | `{"points":[{"lat":48.8584,"lng":2.2945}],"language":"es"}` or `{"lats":[48.8584],"lngs":[2.2945]}` |

`POST /batch` accepts up to **1 MiB** for forward and **2 MiB** for reverse, including JSON syntax and whitespace. Larger bodies, including chunked uploads, return HTTP 413 with `{"error":"Request body too large"}` and CORS headers.

Forward accepts a trimmed query of 1–512 characters or 1–1,000 strings of up to 512 characters per batch. A hit includes `lat`, `lng`, `country`, `confidence` and `timezone`. Missing hits, blank batch entries and hits below the threshold return `null`. Optional `minConfidence` ranges from 0 to 1 and defaults to 0.2. Set it to 0 to keep any candidate.

Reverse accepts latitude within ±90° and longitude within ±180°. Send 1–10,000 points or equal-length numeric columns. Optional `lang` (GET) or `language` (either batch format) localizes the country in `formatted`. A land hit includes `name`, `formatted`, `region`, `country`, `timezone`, `lat`, `lng`, `match` and `distanceKm`. At sea the result is `null`.

### Local verification

Run `just verify-workers` on Apple Silicon with a cached Bun installation of `@cloudflare/workerd-darwin-arm64`. Each Worker gets its own offline workerd process and 128 MiB isolate. Cold time covers the first loopback lookup, including lazy model initialization. Warm timings cover 2,000 sequential lookups. Batch timing includes JSON and HTTP in both directions.

On frozen held/sealed forward benchmarks (unfiltered `minConfidence=0`), `Astra-CFPro-9MB` scored **91.47%** on sealed Overture addresses, **87.71%** on held World addresses, **72.59%** on held Bing place searches, **86.89%** on held real places, and **6.84%** (`35/512`) false positives on held non-places (with **0/400** on real companies and **0/300** on SaaS/CRM junk).

In the reference run below, the 5 MB reverse Worker took **5.10 MB** gzipped, peaked at **74.2 MB** of RAM including WASM, and processed **203k points/s** over HTTP `/batch`.

| Model | gzip-9 combined / summed (B) | Cold (ms) | Warm p50 / p95 (ms) | Batch items/s | Peak (B) incl. WASM |
| --- | ---: | ---: | ---: | ---: | ---: |
| Astra-CFPro-9MB | 9,403,000 / 9,404,632 | 61.27 | 0.712 / 1.337 | 5,893 | 35,470,595 |
| Reverse 5mb | 5,102,033 / 5,100,087 | 460.33 | 0.317 / 0.472 | 202,725 | 74,230,980 |
| Reverse 10mb (rejected) | 9,489,098 / 9,487,546 | 801.79 | reset | — | 134,830,478 at termination |

Measured on ARM64 workerd 2026-12-17. Sizes cover deployment modules concatenated and gzipped individually. For passing runs, the peak is the largest sampled allocated V8 heap plus embedder use and backing storage, with the full exported WASM memory added even to startup samples. The 5mb reader used 53,280,768 WASM bytes. Both map inputs detached after the copy. Sampling can miss transient allocations.

The 10mb reader used 73,465,856 WASM bytes. The inspector-based estimate reached 87,098,334 bytes, but workerd reported 134,830,478 bytes against its 134,217,728-byte ceiling and restarted the isolate after the first response. That prevented a full load measurement. Reproduce with `node apps/verify-workers.mjs --reverse-10mb` from a checkout containing the original 10mb artifacts. This diagnostic is expected to fail the reset assertion.
