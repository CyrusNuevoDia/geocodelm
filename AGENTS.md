# Working on geocodelm

Run commands from the repository root. Use Bun for dependencies and bundles, `just` for project tasks, and Node 24 for the probes and consumer checks that require it. If a tool is missing, run `mise trust && mise install`. Follow [the setup instructions](README.md#development) for a new checkout.

**Run `just build` before `just check` when code, assets, manifests or the README change.** Several tests import the built SDK, and the smoke suite packs the files already in each workspace. A stale build can pass while your change goes untested.

## Geocoding

Lead with the task and call it geocoding. Explain map downloads in “How it works” without presenting them as a separate mode. Keep the public calls `geocode`, `reverseGeocode` and `suggest`, and their `lat` and `lng` results. [The npm examples](README.md#get-started) and the homepage use the same package entries. Default address queries fetch R2 ranges. Keep raw queries local and preserve local place lookup for private sources and offline fallback.

[The SDK builder](scripts/build-addresses.mjs) bundles the portable reader from the same pinned engine as the [Node reader](evals/streets/on-demand/index.mjs). The latter supports offline archives, explicit limits and ranked arrays with `lat` and `lon`. Keep map blocks and country files out of npm. The former `@geocodelm/data` package is outside the release group.

## Place SDK

| Task | Start here |
| --- | --- |
| Trace a text or structured lookup | [geocoder.ts](packages/forward/src/geocoder.ts) orchestrates the search. [address.ts](packages/forward/src/address.ts), [ranking.ts](packages/forward/src/ranking.ts), [confidence.ts](packages/forward/src/confidence.ts) and [batch.ts](packages/forward/src/batch.ts) own the individual decisions. |
| Change how countries and landmarks match | [The router](models/router/) chooses countries. [The country engine](models/countries/engine/) applies [regional rules](models/countries/rules/). [Landmarks](models/landmarks/) owns the sight indexes. |
| Change suggestions | [Autocomplete](packages/autocomplete/src/index.ts) loads one global index. [Core](packages/core/src/suggestions.ts) shares filtering and formatting with forward search. [The index builder](models/autocomplete/build.ts) determines which places ship. |
| Change a GPS lookup | [Reverse](packages/reverse/src/reverse.ts) owns batching, coastal fallback and landmark hooks. [The map engine](models/reverse/src/) owns the spatial lookup. [Core](packages/core/src/timezone.ts) resolves timezones. |
| Change an integration | MapLibre and Leaflet live in [core](packages/core/src/adapters/). The [CLI](packages/forward/src/cli/) and [Google and Mapbox adapters](packages/forward/src/adapters/compat.ts) ship with forward. |
| Change what a consumer installs | Edit the workspace’s `package.json` and source. [build.ts](scripts/build.ts) binds assets and runtime entry points. [package-extras.ts](scripts/package-extras.ts) assembles declarations, adapters, the CLI and package contents. |

Keep [core](packages/core/) private and bundle shared code into consumers. Forward must work with its [Ribbon world model](models/world/ribbon-2mb/) alone. For [optional country data](scripts/datasets.md#country-files-for-forward-search), run `bash scripts/restore-dataset.sh countries` and `export GEOCODELM_DATA="$PWD/datasets/v1/countries"` before importing forward in Node or Bun. Node and Bun load reverse on demand. Test with and without the country files and the optional reverse package. The combined root `dist/` is private.

`geocode` and `candidates` both accept `string | StructuredQuery`. Keep that single API for structured input. Keep address text and coordinates local unless the caller opts into an external provider. Remote map requests can reveal the area being queried. Preserve uppercase acronyms in identifiers (`API`, `URL`, `JSON`), the mixed-case `Id` suffix and third-party API spelling.

## On-demand and offline geocoding

Run `bash scripts/restore-dataset.sh reader` to install the pinned engine, GPS directory and v8 place directory. Add `bash scripts/restore-dataset.sh houses` for offline use and parity checks. Neither requires an SDK build. Start with [the lookup examples and rebuild sequence](scripts/datasets.md).

| Change | Start here |
| --- | --- |
| Route a lookup, bound downloads or change caching | [index.mjs](evals/streets/on-demand/index.mjs) owns `open()`, per-lookup budgets and fallback order. [http.mjs](evals/streets/on-demand/http.mjs) verifies HTTP 206, the requested range and its length. Reject an ignored range before consuming the body. |
| Resolve an address or town | [forward.mjs](evals/streets/on-demand/forward.mjs) reads a candidate block. [spatial.mjs](evals/streets/on-demand/spatial.mjs) checks the original labels and resolves ties. [towns.mjs](evals/streets/on-demand/towns.mjs) handles primary names and broader searches. Hash collisions must never change the answer. |
| Change spatial layout | [gps.mjs](evals/streets/on-demand/gps.mjs) uses a 100 m overlap so a nearest house across a boundary is still visible. Ship `gps.br` with the blocks from the same build. Exact and broad address searches share [tiles.mjs](evals/streets/on-demand/tiles.mjs). Preserve page order and offsets. |

Prioritize address accuracy, then download size and latency. Opening the installed reader makes zero network requests. Aim for one GET, under 128,000 response bytes and a median below 50 ms on a reused connection for common queries. Ambiguous searches may read more by default. The optional `maxBytes` and `maxRequests` limits include directory reads. Reject with `BYTE_LIMIT` or `REQUEST_LIMIT` before issuing an over-budget request.

### Verify reader changes

`just check` covers the SDK. Run the [reader replay](evals/streets/RESULTS.md#reading-house-data-on-demand) separately. Compare ordered results, including misses, with `open({ offline: true })`. Exercise multiple results, partial inputs and ties as well as direct hits. A change to broad search can pass the 150 live queries without exercising the changed files.

- Use the [pinned public inputs](evals/streets/README.md#blind-replays) for wider comparisons. Agreement with disk checks consistency. Score against the reference addresses to measure accuracy.
- Report new connections, fresh readers, different queries on a shared reader and immediate repeats separately. [bench.mjs](evals/streets/on-demand/bench.mjs) supports `FRESH_CONNECTION=1` and `MAX_BYTES=128000`. Include median and p95 latency, GETs and response bytes. Separate the one-time install from per-query traffic.

### Change R2 data safely

The public `geocodelm-data` bucket serves byte ranges directly through `data.geocodelm.cyrusnewday.com`. The [v8 manifest](https://data.geocodelm.cyrusnewday.com/v8/manifest.json) adds the SDK’s city bounds and boundary tiles. The [v7 manifest](https://data.geocodelm.cyrusnewday.com/v7/manifest.json) spans several live prefixes. v1 supplies archive parts, countries and notices. v2 supplies street postings and the number index. v5 supplies shared tiles, routes and town data. v6 supplies the reader and direct lookup blocks. The v7 street directory and city buckets are pinned downloads, so preserve them when rebuilding the earlier layers. Never delete a prefix based on its version number.

1. **Publish new files first.** Use content hashes in filenames and a new root version for layout changes. Keep attribution and licences with the data. Verify hashes and byte ranges through the public hostname. Update the manifest, reader constants and [restore pins](scripts/restore-dataset.sh) together where affected.
2. **Verify the switch.** Test a clean install, both directions, towns and a query that reaches the broader index. Land the reader change before retiring dependencies.
3. **Trace dependencies before cleanup.** Once authorized, inventory every page of objects and trace references through manifests, the installed engine, source and restore scripts. Back up exact keys and verify checksums. Delete only confirmed obsolete objects, then re-list the bucket and retest public lookups. Keep large inputs, backups and replays outside Git. Report any older clients that need to update.

## SDK and site verification

Put SDK behavior tests in the owning workspace’s `test/` directory and register new test files in the [justfile](justfile). Run a focused file directly with Bun while iterating. Before committing, run `just check` and inspect `git status --short --untracked-files=all`.

- **Packages.** `just check` runs `eval-integrity`, `typecheck`, `test`, `smoke` and `verify-workers`. [Smoke tests](scripts/smoke.ts) unpack the three tarballs in an isolated project and exercise Node, Bun, browser bundles, TypeScript and both Worker configurations. They require `workerd` via `WORKERD`, Bun’s cache or `PATH`.
- **Demo.** For a site-only checkout, `bash scripts/restore-inputs.sh pages` restores the released SDK and media. After changing [the site](apps/README.md) or bundled code, run `just site && node apps/web/look.mjs datasets/page/shots` with local Playwright and Chromium. The check starts its own server. Inspect desktop and mobile, cached reloads, offline interactions and console errors. Edit `apps/web/` and leave `datasets/page/site/` generated.
- **Workers.** `just verify-workers` skips when Bun’s cache lacks the macOS ARM64 binary. Report a skip explicitly. For memory or asset-loading changes, run `just verify-memory` with `datasets/addresses/tuning.jsonl` available. Test the [combined public Worker](apps/README.md#one-worker-for-addresses-and-gps) with the [live R2 probe](evals/streets/RESULTS.md#memory-with-the-javascript-packages). The full split probe is `node evals/runtime/workerd-isolate-mem.ts dist --worker-only --world-service`.

### Benchmark claims and charts

The [homepage benchmarks](apps/web/benchmarks.js) use saved counts. Fast uses the [warm address median](evals/streets/RESULTS.md#reading-house-data-on-demand). Accurate uses the population-weighted score on the local 5 MB reverse map. Free refers to local lookups. Keep the [results](evals/streets/RESULTS.md), README, [composite](evals/streets/composite.svg) and [directional](evals/streets/directions.svg) SVGs, plotted points and [browser assertions](apps/web/look.mjs) in sync. Keep the same-map comparison separate from archived runs and on-demand R2 timings.

Use the [deployed replay](evals/streets/RESULTS.md#deployed-geocoding) for headline performance. Time calls through the public hostname and score the actual replies, including errors and misses. Lead the storage chart with the **entire R2 bucket**. Sum object sizes across every page, date the inventory and compute percent smaller as `100 × (1 − bucket bytes / competitor bytes)`. State that competitors use local serving files. The 1.17 GB offline index, 98 KB reader download and median query transfer are different quantities.

Keep the four-server chart local. The composite gives text and GPS equal weight for accuracy and p95 response time separately. Use one preloaded geocodelm point from the same four-worker Mac comparison. Verify that traffic reaches all four Capillary workers. State the scoring rule and denominator. The 100 m house-number test and the 25 m street-and-number test answer different questions.

For [server RAM](evals/streets/RESULTS.md#server-memory-on-macos), use the same query IDs and concurrency on all four servers. Keep physical footprint and resident size separate. A shared map page can appear in several mappings. Report Worker isolate and SDK memory separately from server peaks.

### Size and runtime limits

| Published tarball | Maximum bytes | Constraint |
| --- | ---: | --- |
| `@geocodelm/autocomplete` | 750,000 | `suggest.bin` must fit in 620,000 bytes at Brotli quality 11. |
| `@geocodelm/forward` | 5,150,000 | Ship zero WASM modules. Keep Bun ESM splitting so the browser and Worker entries share code. |
| `@geocodelm/reverse` | 5,500,000 | Use the 5 MB map. The web demo uses the 2 MB map. |

Keep the SDK below 100 MB peak in a single 128 MiB isolate with zero resets. Splitting via `env.WORLD` must remain optional. The [standalone Workers](apps/README.md) must also run without resets or R2. Keep gzip-9 size below 9.6 MB for forward and 9.8 MB for reverse. The 10 MB reverse map exceeded the isolate limit on the first request.

Both Workers must read request bodies incrementally up to `MAX_BODY_BYTES` before returning HTTP 413. Rejecting on `Content-Length` alone can race the client’s write and cause `EPIPE`.

## Evaluations and generated files

Use `just eval-tuning` for iteration. [Country](evals/countries/judge/), [outside](evals/forward/outside.ts) and [world](evals/world/) evaluations also have tuning inputs. Keep held and sealed data out of inspection, fitting, thresholds and query-specific fixes. Run a held or sealed audit once after changes are final. Never modify its fixtures.

`just eval-integrity` verifies the four **scripts** listed in [product-evals.sha256](evals/product-evals.sha256). Investigate mismatches before changing a digest. When reporting the held reverse timezone-border score, disclose that both the timezone and coastal tables use the full GeoNames `cities500.txt`. That makes the score a measure of spatial coverage. It can’t tell you how well the model generalizes to withheld settlements.

| Generated output | How to reproduce it |
| --- | --- |
| Forward weights and abstention calibration | Run `node packages/forward/build/fit-weights.ts` to compare against the checked-in weights. Add `write` to regenerate them. Never edit the numbers by hand. |
| Timezones and coasts | Run `node packages/core/build/timezones.ts` for timezones or add `--coasts` for the coastal table. After a timezone change, bundle `packages/core/src/timezone.ts` with `bun build --target=browser --minify` and sync the plain JavaScript to both `apps/worker-*/timezone.js` files. |
| Rare landmark index | Run `node models/landmarks/build/rare-index.ts` to rebuild `models/landmarks/dist/rare.bin`. |
| Standalone forward model | Run `sh models/world/cf-pro-9mb/rebuild.sh`. It verifies `checksums.txt` before replacing the output. Sync `model.bin` and `index.js` to `apps/worker-forward/dist/`. |

Keep datasets, binary models, WASM, package builds and site output out of Git. Keep the standalone forward Worker’s [JavaScript engine](apps/worker-forward/dist/index.js) in source control. For an authorized release refresh, use `COPYFILE_DISABLE=1 tar -czf` to package the affected inputs as `dist.tar.gz`, `fixtures.tar.gz`, `workers-assets.tar.gz` or `web-assets-v2.tar.gz` (landscape, film and social preview). Test [the restore script](scripts/restore-inputs.sh) in an empty destination before replacing assets on the `build-inputs` GitHub release. It skips existing files. The standalone Workers are templates for users to deploy.

## Deployments and releases

[Pages](.github/workflows/deploy-pages.yml) builds the site. [Deploy R2](.github/workflows/deploy-r2.yml) exports the SDK CDN bundle from the restored `dist/`. Publish the on-demand map files separately. Manual R2 runs default to a dry run, and incomplete configuration also forces a preview. Both workflows use [path filters](.github/change-filters.yml) on pushes to `main`. Check the actual job and the public asset before reporting a deployment.

For a user-visible package change, run `bunx changeset` and commit the generated note. The three public workspaces share a build manifest and must ship at the same version. [Changesets](.changeset/config.json) keeps them together and excludes private core.

When preparing a release, run `bunx changeset version && bun install` so the lockfile matches the new versions. Run `just build && just check` and review `bunx changeset publish-plan`. Once the version changes are on `main`, an authorized maintainer can dispatch [Publish to npm](.github/workflows/publish.yml) from that branch. Each package must trust `publish.yml` on npm and allow direct publishing.

The workflow checks each pending tarball’s metadata, size and file list with `scripts/smoke.ts --from-pack-dir` and publishes those same archives. Run the full consumer tests locally with `just check`. Verify all three registry versions and install the published tarballs before deploying the updated site. Pages resolves the SDK versions in the workspace manifests, so publish the version bump before merging site changes. Use the byte counts from the release workflow for download sizes.
