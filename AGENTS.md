# AGENTS.md

Instructions and invariants for AI agents and contributors working in `geocodelm`.

## Overview

`geocodelm` ships four scoped packages built from `packs/join/` (no umbrella `geocodelm` package):

- `@geocodelm/autocomplete` — Global prefix/typo suggestion index (`suggest.bin`), MapLibre and Leaflet adapters.
- `@geocodelm/reverse` — Offline 5 MB reverse-geocoding map (`map.wasm`, `map.bin`, `names.bin`), coastal fallback, and IANA timezone lookup.
- `@geocodelm/forward` — Pure-JS 2 MB Ribbon world fallback (`0` WASM), structured and free-text geocoding, `geocodeBatch`, streaming `geocodelm` CLI, MapLibre/Leaflet adapters, and Google Geocoding + Mapbox Geocoding v6 compatibility layers (with optional Smart Hybrid escalation). No Photon adapter and no separate `geocodeStructured` function (`geocode` and `candidates` accept `string | StructuredQuery`).
- `@geocodelm/data` — 250 country packs plus 3 split sights packs (`IN`, `RU`, `US`) for offline Node/Bun use or R2/CDN hosting.

Two standalone, zero-R2 Cloudflare Workers Paid templates live under `workers/` (`workers/forward/` using `forward/cf-pro-9mb/`, `workers/reverse/` using `reverse/5mb/`). These are user-deployable templates — maintainers verify them locally in `workerd` and publish their binary assets to the `build-inputs` GitHub release, rather than deploying hosted Worker instances.

## Toolchain

Managed via `mise.toml` (`bun = "latest"`, `just = "latest"`, `node = "24"`). Run `mise trust && mise install` if any tool is missing.

- **Use `bun` and `just`, not `npm` / `npx`.**
- Node 24 remains in `mise.toml` for `workerd` verification harnesses (`workers/verify.mjs`, `bench/runtime/workerd-isolate-mem.ts`), `.github/scripts/r2-sync.test.mjs`, and dual-runtime consumer smoke checks in `packs/join/build/pack-smoke.ts`.

### Key commands

| Command | Purpose |
| --- | --- |
| `just check` | Required pre-commit gate: `eval-integrity`, `typecheck`, `test`, `smoke`, and `verify-workers` (when darwin-arm64 `workerd` is cached). |
| `just build` | Builds `packs/join/dist/` and all four publishable packages under `packs/join/dist/packages/`. |
| `just typecheck` | Strict `tsc --noEmit` across SDK, adapters, CLI, build/fit scripts, sights builder, and site builder. |
| `just test` | Runs all SDK, timezone, autocomplete, reverse, compat, adapter, CLI, sights, and R2-sync tests. |
| `just smoke` | Packs all four `@geocodelm/*` tarballs via `bun pm pack` and verifies offline consumer usage in Node, Bun, browser bundles, strict `tsc`, and single/split `workerd`. |
| `just site` | Builds the interactive demo and `how-it-works.html` into `data/page/site/`. |
| `just verify-workers` | Runs both standalone Workers in offline 128 MiB ARM64 `workerd` (size, latency, batch throughput, 413 handling, 0 resets). |
| `just verify-memory` | Measures SDK isolate peak/retained memory across single and split Workers in `workerd`. |
| `just eval-tuning` | Runs tuning-split product benchmarks (safe for iterative hill-climbing). |

### Restoring gitignored build inputs on a fresh clone

Compiled binaries and GeoNames fixtures are gitignored and hosted on the `build-inputs` GitHub release:

```sh
gh release download build-inputs -p dist.tar.gz -p fixtures.tar.gz -p workers-assets.tar.gz -D /tmp/geocodelm-inputs
tar -xzf /tmp/geocodelm-inputs/dist.tar.gz --skip-old-files
tar -xzf /tmp/geocodelm-inputs/fixtures.tar.gz --skip-old-files
tar -xzf /tmp/geocodelm-inputs/workers-assets.tar.gz --skip-old-files
```

## Repository map

| Path | Owns |
| --- | --- |
| `packs/join/` | Core SDK (`geocoder.ts`, `choose.ts`, `sights.ts`, `suggest-engine.ts`, `reverse.ts`, `timezone.ts`, `weights.ts`), Google/Mapbox adapters (`adapters/`), CLI (`cli/`), and package builders (`build/`). |
| `packs/engine/` | Binary country-pack reader and length-bucketed spelling/edit matching. |
| `packs/sights/` | Sights pack format (`format.ts`), dual-table global sight retrieval (`index.ts`), and deterministic index builders (`build/`). |
| `packs/router/` | Compact country router (`router.bin`) and trainer. |
| `forward/ribbon-2mb/` | Pure-JS 2 MB world fallback embedded in `@geocodelm/forward` (`0` WASM, ~10 MB `workerd` RAM). |
| `forward/cf-pro-9mb/` | Standalone ~9.4 MB gzip model + reproducible builder (`rebuild.sh`) powering `workers/forward/`. |
| `reverse/` | WASM reverse-geocoding engine (`src/index.ts`), `5mb/` SDK & Worker map, and `2mb/` browser demo map. |
| `workers/` | Self-hosted zero-R2 Cloudflare Workers (`forward/`, `reverse/`) and local `workerd` harness (`verify.mjs`). |
| `page/` | Static landing/demo site (`index.html`), explainer (`how-it-works.html`), Bun site builder (`build.ts`), and Playwright audit (`look.mjs`). |
| `bench/` | Product eval suites (`precision-recall.ts`, `crm-real.ts`, `picker-real.ts`, `reverse-edge.ts`, `abstention.ts`, `autocomplete.ts`, `outside.ts`, `world/`), frozen SHA-256 manifest (`product-evals.sha256`), and runtime memory probes (`runtime/`). |
| `.github/` | CI (`ci.yml`), GitHub Pages deploy (`deploy-pages.yml`), R2 CDN sync (`deploy-r2.yml`, `scripts/r2-sync.mjs`). |

## Hard budgets and invariants

Do not merge changes that violate any of these constraints:

1. **Tarball & asset ceilings** (enforced in `packs/join/build/pack-smoke.ts` and `packs/join/suggest-engine.test.ts`):
   - `@geocodelm/forward`: `≤ 4,960,000 B` tarball, **`0` WASM modules**. Keep Bun ESM `--splitting` enabled in `packs/join/build/build.ts` so `index.js` and `worker.js` share `reverse.ts` / `timezone.ts` chunks without duplication.
   - `@geocodelm/autocomplete`: `≤ 750,000 B` tarball; `suggest.bin ≤ 620,000 B` Brotli-11.
   - `@geocodelm/reverse`: `≤ 5,500,000 B` tarball.
   - `@geocodelm/data`: `≤ 50,000,000 B` tarball.
2. **Cloudflare Worker 128 MiB isolate safety:**
   - Single-Worker SDK (`just verify-memory`) must stay well under 128 MiB (`< 100 MB` peak) with `0` resets; `env.WORLD` splitting must remain optional.
   - `workers/forward`: `< 9.6 MB` gzip-9, `0` resets (`~35 MB` peak).
   - `workers/reverse`: `< 9.8 MB` gzip-9, `0` resets (`~74 MB` peak on `5mb`). Do **not** upgrade `workers/reverse` to `reverse/10mb` — it hits `134.8 MB` and triggers an isolate reset on the first request.
3. **Streaming `413` handling in Workers:** Both `workers/forward/worker.js` and `workers/reverse/worker.js` must read request bodies incrementally up to `MAX_BODY_BYTES` before returning HTTP `413`. Rejecting early on `Content-Length` without reading races with client writes and surfaces `EPIPE`.
4. **Timezone sync:** Whenever `packs/join/timezone.ts` changes, regenerate/sync the plain JS copies at `workers/forward/timezone.js` and `workers/reverse/timezone.js` (zero TypeScript syntax).
5. **No tracked build binaries:** Never `git add` `.bin`, `.wasm`, `packs/join/dist/`, or `data/page/site/`. Verify `git status --untracked-files=all -s` before committing.

## Evaluation discipline (strict zero-leakage)

1. **Frozen fixtures:** `bench/product-evals.sha256` locks the product eval datasets. Never edit held or sealed fixtures; `just eval-integrity` must always pass.
2. **Split separation:**
   - Iterate **only** on tuning splits (`just eval-tuning`, `packs/judge/score.ts`, `bench/outside.ts`, `bench/world/score.ts ... -tuning.jsonl`).
   - **Never** read, fit, tune thresholds, or add query-specific rules against `--held` or `--sealed` data. Run `--held` / `--sealed` suites once after changes are finalized as an untouched audit.
3. **Reproducible artifacts:**
   - Never hand-edit `packs/join/weights.ts`; regenerate it via `packs/join/build/fit-weights.ts` (and `fit-abstention.ts` for calibration).
   - Regenerate `packs/sights/dist/rare.bin` via `packs/sights/build/rare-index.ts`.
   - Regenerate `forward/cf-pro-9mb/dist/model.bin` and `checksums.txt` via `forward/cf-pro-9mb/rebuild.sh`, then copy `model.bin` and `index.js` into `workers/forward/dist/`.
4. **Known eval caveat:** Both `packs/join/timezone.ts` and the coastal settlement table in `packs/join/reverse.ts` are built deterministically from GeoNames `cities500.txt`. State transparently when reporting `bench/reverse-edge.ts --held` that its timezone-border score reflects full-GeoNames spatial coverage rather than geographically withheld settlements.

## Conventions & UI verification

- **Identifier casing:** Keep acronyms uppercase in camelCase/PascalCase (`URL`, `HTTP`, `JSON`, `API`, `DB`, `EXIF`, `GPX`), except the `Id` suffix (`placeId`, `buildId`) and matching third-party library names at call sites.
- **Website & demo changes:** After modifying `page/index.html`, `page/how-it-works.html`, or `page/build.ts`, run `just site` and verify with Playwright via `node page/look.mjs data/page/shots` (must report 0 console/page errors and pass offline assertions). Keep `page/look.mjs` assertions aligned with any copy/command changes in `page/index.html`.
- **Refreshing `build-inputs` release:** When `packs/join/dist`, `packs/sights/dist`, `forward/ribbon-2mb/dist`, `workers/forward/dist/model.bin`, or `reverse/{2mb,5mb}/dist` change, repackage with `COPYFILE_DISABLE=1 tar -czf` (`dist.tar.gz`, `fixtures.tar.gz`, `workers-assets.tar.gz`) and upload with `gh release upload build-inputs --clobber` so CI and GitHub Pages build against the latest assets.
