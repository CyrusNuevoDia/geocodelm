# Working on geocodelm

Run commands from the repository root. Use Bun for dependencies and bundles, `just` for project tasks, and Node 24 for the probes and consumer checks that require it. If a tool is missing, run `mise trust && mise install`. Follow [the setup instructions](README.md#development) for a new checkout.

**Run `just build` before `just check` when code, assets, manifests or the README change.** Several tests import the built SDK, and the smoke suite packs the files already in each workspace. A stale build can pass while your change goes untested.

## Where to make a change

| Task | Start here |
| --- | --- |
| Trace a text or structured lookup | [geocoder.ts](packages/forward/src/geocoder.ts) orchestrates the search. [address.ts](packages/forward/src/address.ts), [ranking.ts](packages/forward/src/ranking.ts), [confidence.ts](packages/forward/src/confidence.ts) and [batch.ts](packages/forward/src/batch.ts) own the individual decisions. |
| Change how countries and landmarks match | [The router](models/router/) chooses countries. [The country engine](models/countries/engine/) applies [regional rules](models/countries/rules/). [Landmarks](models/landmarks/) owns the sight indexes. |
| Change suggestions | [Autocomplete](packages/autocomplete/src/index.ts) loads one global index. [Core](packages/core/src/suggestions.ts) shares filtering and formatting with forward search. [The index builder](models/autocomplete/build.ts) determines which places ship. |
| Change a GPS lookup | [Reverse](packages/reverse/src/reverse.ts) owns batching, coastal fallback and landmark hooks. [The map engine](models/reverse/src/) owns the spatial lookup. [Core](packages/core/src/timezone.ts) resolves timezones. |
| Change an integration | MapLibre and Leaflet live in [core](packages/core/src/adapters/). The [CLI](packages/forward/src/cli/) and [Google and Mapbox adapters](packages/forward/src/adapters/compat.ts) ship with forward. |
| Change what a consumer installs | Edit the workspace’s `package.json` and source. [build.ts](scripts/build.ts) binds assets and runtime entry points. [package-extras.ts](scripts/package-extras.ts) assembles declarations, adapters, the CLI and package contents. |

Keep [core](packages/core/) private and bundle shared code into consumers. Forward must work with its [Ribbon world model](models/world/ribbon-2mb/) alone. It discovers [data](packages/data/) for local country files and loads reverse on demand. Test both with and without these optional peers. The combined root `dist/` is private.

`geocode` and `candidates` both accept `string | StructuredQuery`. Keep that single API for structured input. Local queries stay local unless a caller configures an external fallback or hybrid provider. Preserve uppercase acronyms in identifiers (`API`, `URL`, `JSON`), the mixed-case `Id` suffix and third-party API spelling.

## Verification

Put behavior tests in the owning workspace’s `test/` directory and register new test files in the [justfile](justfile). Run a focused file directly with Bun while iterating. Before committing, run `just check` and inspect `git status --short --untracked-files=all`.

- **Packages.** `just check` runs `eval-integrity`, `typecheck`, `test`, `smoke` and `verify-workers`. [Smoke tests](scripts/smoke.ts) unpack the four tarballs in an isolated project and exercise Node, Bun, browser bundles, TypeScript and both Worker configurations. They require `workerd` via `WORKERD`, Bun’s cache or `PATH`.
- **Demo.** After changing [the web app](apps/web/) or its bundled code, run `just site` and `node apps/web/look.mjs datasets/page/shots`. Check mobile and desktop, offline reloads, and zero page or console errors. Update assertions alongside intentional UI or copy changes.
- **Workers.** `just verify-workers` skips when Bun’s cache lacks the macOS ARM64 binary. Report a skip explicitly. For memory or asset-loading changes, run `just verify-memory` with `datasets/addresses/tuning.jsonl` available. The full split probe is `node evals/runtime/workerd-isolate-mem.ts dist --worker-only --world-service`.

### Size and runtime limits

| Published tarball | Maximum bytes | Constraint |
| --- | ---: | --- |
| `@geocodelm/autocomplete` | 750,000 | `suggest.bin` must fit in 620,000 bytes at Brotli quality 11. |
| `@geocodelm/forward` | 4,960,000 | Ship zero WASM modules. Keep Bun ESM splitting so the browser and Worker entries share code. |
| `@geocodelm/reverse` | 5,500,000 | Use the 5 MB map. The web demo uses the 2 MB map. |
| `@geocodelm/data` | 50,000,000 | Include 250 country files and separate landmark files for India, Russia and the US. |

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

Keep datasets, binary models, WASM, package builds and site output out of Git. Keep the standalone forward Worker’s [JavaScript engine](apps/worker-forward/dist/index.js) in source control. For an authorized release refresh, use `COPYFILE_DISABLE=1 tar -czf` to package the affected inputs as `dist.tar.gz`, `fixtures.tar.gz` or `workers-assets.tar.gz`. Match [the restore script](scripts/restore-inputs.sh), verify a fresh restore, then replace the affected assets on the `build-inputs` GitHub release. The standalone Workers are templates for users to deploy.

## Releases

For a user-visible package change, run `bunx changeset` and commit the generated note. The four public workspaces share a build manifest and must ship at the same version. [Changesets](.changeset/config.json) keeps them together and excludes private core.

When preparing a release, run `bunx changeset version && bun install` so the lockfile matches the new versions. Run `just build && just check` and review `bunx changeset publish-plan`. Once the version changes are on `main`, an authorized maintainer can dispatch [Publish to npm](.github/workflows/publish.yml) from that branch. The workflow packs the Changesets plan, checks the four public workspaces and each pending tarball with `scripts/smoke.ts --from-pack-dir`, then publishes those same archives. Keep experimental street data outside the SDK. Each package must trust `publish.yml` on npm and allow direct publishing.
