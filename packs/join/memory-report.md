# Worker memory at c13eb8e

Keep the 5mb reverse map and move the world fallback to a separate Worker. The highest request-boundary sample across three 150-address runs of that prototype was **91.408 MB per isolate**. With the compact readers and the existing join policy, the worldwide run still reached **180.293 MB**. The engine changes alone don't make the current package safe to deploy.

I tested the wiring in a temporary package. The checkout's join sources and `packs/join/dist` weren't updated by this work. All sizes below are decimal MB. Peaks are observations, not upper bounds on memory during a synchronous decode or concurrent requests.

## Worker measurements

Each scenario started in a fresh local workerd process. The first two columns use the same join code from c13eb8e, 20,000,000-byte Worker cache, opaque compressed assets, 5mb reverse and 2mb world. Only the engine code changes. The last two columns use the proposed wiring below with those same models.

| Workload | Before peak | Compact engines peak | Prototype main peak | Prototype WORLD peak |
| --- | ---: | ---: | ---: | ---: |
| Mixed API, 11 requests | 118.919 | 70.069 | 57.033 | 1.085 |
| 150 worldwide, 37 countries | 181.009 | 180.293 | 87.505 | 87.772 |
| All 12 named countries | 61.527 | 46.357 | 49.392 | 1.085 |

The mixed trace includes geocode, global and scoped suggestions (Chinese characters and romanized prefixes), reverse, forward batch and rural reverse batch. It didn't invoke the world model. The worldwide trace uses the midpoint of each of 150 equal spans of `data/addresses/tuning.jsonl`, with no country hint. This checkout lacks the old probe's `data/packs/router/tuning.jsonl`. The last trace asks for San José in US, GB, CA, AU, DE, FR, ES, IT, NL, BR, JP and CN in that order. These traces differ from the older 128.7/155.7 MB observations.

| Worldwide prototype run | Main peak | WORLD peak | Main after GC | WORLD after GC |
| --- | ---: | ---: | ---: | ---: |
| 1 | 87.505 | 87.772 | 3.575 | 72.247 |
| 2 | 87.567 | 90.361 | 3.574 | 72.227 |
| 3 | 84.576 | 91.408 | 3.570 | 72.244 |

The response digests matched across baseline, compact engines and split 5mb prototype. The first 16 SHA-256 hex digits were `87632229fa50374d` for mixed, `f8f80c7fc692c2a5` for worldwide and `2211651197c97afd` for country-given. Running the separate world model on **every** address, including ones that wouldn't need fallback, peaked at 94.270 MB in run 1. That leaves little margin to add other work there.

At request 125 the compact single isolate held 69.338 MB of JS heap, 71.699 MB of backing storage and 39.256 MB of WASM. After forced collections it held 14.426 MB total. LRU eviction alone leaves the dead buffers waiting for GC. The same split setup without explicit pack disposal reached 106.074 MB in a repeat, even with a zero-byte shared cache. The reverse engine wasn't called in that workload.

## Node component measurements

Each row runs in a fresh Node process with `--expose-gc`. Retained is the delta after three GC turns with the reader live. Open sample is the delta immediately after creation, before explicit GC, including the raw input when still allocated. It can miss earlier transients. Open time is the median of three creations with inputs already read. Raw bytes include WASM binaries for the two engines that use them. Unchanged readers are controls, so small differences reflect run variation.

| Component | Raw bytes | Retained before | Retained after | Open sample before | Open sample after | Open ms before | Open ms after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| router.bin | 1,989,368 | 3.092 | 3.092 | 3.304 | 3.304 | 3.993 | 3.570 |
| cities.bin | 56,277 | 1.786 | 1.786 | 2.152 | 2.184 | 1.951 | 1.906 |
| suggest.bin | 709,711 | 4.364 | 4.364 | 6.522 | 6.554 | 13.533 | 13.261 |
| index.bin | 766,249 | 3.591 | 3.591 | 3.659 | 3.659 | 3.533 | 3.521 |
| rare.bin | 413,431 | 1.920 | 1.920 | 1.989 | 1.982 | 2.653 | 2.586 |
| words.bin | 189,416 | 0.961 | 0.961 | 2.111 | 2.021 | 11.498 | 11.140 |
| US | 2,416,918 | 8.345 | 4.860 | 10.066 | 8.059 | 35.477 | 33.929 |
| FR | 2,850,142 | 11.160 | 6.647 | 11.626 | 10.589 | 60.595 | 54.314 |
| DE | 2,570,141 | 9.820 | 5.728 | 10.330 | 9.242 | 56.932 | 33.198 |
| JP | 1,225,999 | 7.725 | 2.832 | 11.819 | 4.283 | 152.340 | 14.607 |
| CN | 2,098,609 | 19.230 | 5.312 | 25.126 | 10.961 | 234.447 | 25.236 |
| apart/US sights | 685,162 | 0.847 | 0.847 | 0.895 | 0.895 | 0.013 | 0.007 |
| forward/final/2mb | 5,314,430 | 74.046 | 74.049 | 95.042 | 93.821 | 347.121 | 336.328 |
| reverse/final2/5mb | 6,261,666 | 62.283 | 53.471 | 62.345 | 59.795 | 398.542 | 395.989 |
| reverse/final2/2mb | 2,055,460 | 48.038 | 45.474 | 48.099 | 47.590 | 519.930 | 502.991 |

The five country rows use standalone `packs/dist` files. The Worker uses its actual joined files, including trimmed FR, DE and CN and any bundled sights. The separate US sights row excludes the shared words reader. Its open is cheap because the reader defers indexing.

| Pack | After first exact find, before → after | After fuzzy and suggestions, before → after | First exact find ms, before → after |
| --- | ---: | ---: | ---: |
| US | 9.108 → 5.575 | 10.052 → 6.745 | 7.540 → 7.595 |
| FR | 14.506 → 8.745 | 15.598 → 10.310 | 30.181 → 27.485 |
| DE | 11.848 → 6.712 | 12.930 → 8.459 | 14.672 → 13.827 |
| JP | 8.119 → 3.737 | 12.272 → 6.614 | 3.463 → 98.737 |
| CN | 19.322 → 7.742 | 34.258 → 15.921 | 3.291 → 178.638 |

**East Asia.** CN's old hash stage kept 9.857 MB of typed arrays, including the temporary hashes and owners. The new table uses one 32-bit word per slot and checks actual spellings on hits. It builds on the first name lookup, so a completion-only pack skips it. CN open plus first find took about 204 ms versus 238 ms before. JP took about 113 ms versus 156 ms. The runtime keeps encoded name streams with offsets every eight records, shares one postcode table across matching, evidence and suggestions, and stores fuzzy and completion keys in flat arrays. CN's pre-GC sample after the warm-up fell from 65.480 to 20.300 MB. The small sound and variant dictionaries remain Maps.

**Other packs.** US, FR and DE retained 41.8%, 40.4% and 41.7% less on open. Their pre-GC open samples fell only 19.9%, 8.9% and 10.5%, below the requested 35–45%. The input and decoded tables coexist during the call. The old stream callback also pinned the input after return, although the Worker already detached non-Asian inputs. Coordinates now decode in place, hash chains use fewer heads and narrower links where possible, numeric postcodes use 32 bits through nine digits, and fuzzy masks are built on demand without losing any bits. Display patches decode by byte range.

## Reverse memory

The standalone Worker holds the engine across GC and calls a rural point to force grid construction. The peak includes opening the files. The retained columns break out the entire isolate, including the harness.

| Model | Peak before → after | Retained before → after | JS heap before → after | Backing storage before → after | WASM before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5mb | 64.218 → 60.633 | 64.072 → 54.372 | 0.939 → 0.941 | 8.017 → 0.150 | 55.116 → 53.281 |
| 2mb | 49.765 → 48.435 | 49.623 → 46.377 | 0.939 → 0.942 | 3.398 → 0.150 | 45.285 → 45.285 |

The old grid already used typed linked lists. It cost 969,744 / 763,508 bytes for 5mb / 2mb, plus 710,544 / 504,308 bytes for the label lookup. A closure retained 6,187,027 / 1,980,821 bytes of input data in standalone readers. The joined loader already detached those files. Scalar town strings weren't cached. Batch readers now limit their caches to 16,384 points and avoid three whole-batch label arrays.

The decoder grows to 32,440,320 / 15,990,784 bytes at `room` and 53,280,768 / 45,285,376 at `open`. WASM can't shrink those pages. The new CSR grid, label lookup and batch scratch fit inside the finished centroid workspace. This depends on `towns.h` allocating three doubles per non-loose label immediately before table 0, with `map.cpp` aligning allocations to 16 bytes. Recheck that layout when replacing map.wasm. Both current maps fit, and smaller workspaces use `reserve`.

## Merge wiring

1. **Keep world outside the main isolate.** In `geocoder.ts`, change both world requests in `searchWhole` to yield a typed request such as `{ world: text }` and resume with the actual `World` hit or null. Preserve the appended country name on the missing-pack path. The synchronous scorer can call its resident model. The async driver should await the service at that yield and pass the result to `work.next`, preserving all subsequent ranking, filtering and retries. A generic fallback callback after selection changes the answers.
2. **Give WORLD its own instance.** In the Worker entry generated by `build/build.ts`, bind `env.WORLD` to a separate Worker. POST `JSON.stringify(["forward", text])`, check the status and return its JSON. Instantiate `forward/final/2mb` once there using the three imported modules and six data files, as in the judge's `loadWorld`. Transfer `places.bin` and `weights.bin` to zero length after creation. Keep `memory.bin` because the reader uses its views. Clear a failed initialization promise so another call can retry. Don't instantiate the model in the API Worker, even briefly.
3. **Limit decoded country lifetime.** The measured prototype used `connect(files, 0, config)` for Workers, `transport: "http"` with raw bytes from the disk binding, and the existing serial batch path. Use the unprefixed raw asset paths with HTTP content decoding on the host. Keep Node and browser defaults. After `withRegions(pack, openPack(pack))`, detach the input for every country, including Asian packs. Don't detach sights or index buffers still read by the returned objects. Keep `rare` request-local and drop it after extracting countries when it won't be reused.
4. **Release buffers only under exclusive ownership.** In the serial prototype, call `pack.dispose?.()` on the country values in the request's `mine` after lookup completes and after suggestion winners resolve their regions. In the merge, use `finally` for errors and aborts. A zero-byte cache still coalesces in-flight loads across requests. Make country loads request-private or count borrowers until the last one finishes. Never dispose on LRU eviction alone, or while a pending, cached, weakly reusable or in-flight reader can still be returned. Repeated disposal is safe. Disposed packs can't be queried again.
5. **Keep 5mb by default.** The tested split setup fit with 5mb and preserved its 99.7% score. The 2mb option saves about 8 MB retained and scores 99.4%. Neither addresses world churn. A zero shared budget means repeated cold loads, including reverse and scoped suggestions. The warm latency figures below apply to resident engines. For warm SDK traffic, serve reverse from its own resident Worker and test that separately before sharing any cache with the API. The serial prototype doesn't establish a concurrent production bound.

## Reproduce and verify

Run `node bench/runtime/workerd-isolate-mem.ts packs/join/dist` from the repo root. Node measures the current source and standalone bundles. The joined scenarios execute the **supplied Worker bundle**, so an untouched dist still contains the old engines. For the compact comparison I used a temporary copy of the c13eb8e join sources, overlaid the three changed pack readers, and ran its normal `build/build.ts` with `out=` pointing to a temporary package. Both 5mb packages verified asset build ID `069eec8a4c329b7f50bbcf60`. That ID covers assets, not JS.

Use `--node-only`, `--worker-only` or `--scenario=worldwide` for narrower runs. With a Worker built to use the service protocol above, run `node bench/runtime/workerd-isolate-mem.ts <temporary-package> --worker-only --world-service`. This exposes the service and measures both isolates independently. It doesn't rewrite the SDK. The worldwide check fails if the SDK never calls WORLD. The temporary prototype used the changes above only in the generated test bundle. The measured fixture is available locally while the temporary directory exists. From the repo root, run

```sh
node bench/runtime/workerd-isolate-mem.ts /tmp/geocodelm-mem.LvpqXg/dispose --worker-only --world-service
```

That fixture is for sequential measurement only. It releases pack buffers at successful completion and assumes no overlapping borrowers. It is unsafe to deploy as-is.

Node v26.14.0 counts heapUsed + external + tracked WASM. ArrayBuffers are already included in external. Local workerd 2026-12-17, V8 16.0.141.12, uses inspector `Runtime.getHeapUsage` usedSize + backingStorageSize + live WASM pages. A weak set deduplicates shared memories, including imports. Weak references let unused memories be collected. The judge samples after each API request without forcing collection between requests, then collects three times for retained memory. Neither process RSS nor reserved address space is part of the total. GC timing varies. A second run of the untouched package reached 187.306 MB worldwide.

- `node packs/engine/suggest.test.ts` passed. Warm p95 in ms was US 0.125, FR 0.369, DE 0.246, JP 0.250 and CN 0.278.
- Against c13eb8e, 500 queries each for US, FR, DE, JP and CN had zero changed full find results, including evidence. The first 100 prefixes per country also matched. Inputs came from the address, world address and world lookup tuning sets in that order, deduplicated per country. A second smoke pass checked regionAt, two finds and two suggestions on all 250 packs after detaching their inputs. Weak references confirmed the five tested raw inputs collected without caller detachment.
- `node reverse/final2/test/batch.test.ts` passed 4,037 comparisons per map. The median 500-point rural batch was 1.57 ms for 5mb and 1.29 ms for 2mb. A separate comparison against the old bundles matched all 177,636 / 126,077 towns and 65,539 labels and batch results per map across chunk boundaries.
- `node bench/reverse.ts reverse/final2/5mb dev` and its 2mb counterpart scored 99.7% and 99.4%, with p95 of 0.011 and 0.012 ms respectively. The changed TypeScript files passed a scoped strict type check.
