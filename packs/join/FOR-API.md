# What `extras/api` has to change to use the country packs

PLAN.md decided at 17:35 that `extras/api` doesn't ship: the package is `geocode()` from here and `reverseGeocode()` from `reverse/final`. This stays for whoever joins the two, or brings the extras back.

`packs/join` gives `geocode()` and `candidates()` for towns, areas and postcodes in all countries. `extras/api` keeps its public functions, its checks of what callers pass, typed positions and the timezone. It drops the forward package, the choice between area and town, and the postcodes file.

## The core to call

```ts
import { connect, type Files, type Place, type Options } from "../../../packs/join/geocoder.ts"

const packs = connect(files, room)              // room: bytes that may stay in memory between searches. 90e6 in a Worker, 250e6 elsewhere
await packs.geocode(text, { country, near })    // Place | null
await packs.candidates(text, { country, near, limit })   // Place[], the first is what geocode gives
const all = await packs.open(codes)             // { forward(text, options), candidates(text, options) } without promises, for the scorers only
```

`Files` says where the bytes come from: `router()`, `cities()` (the countries of large cities, from `build/cities.ts`), `pack(country)` (undefined for a country without a pack) and `world()`, which gives an opened package for the whole world. `packs/join/build/build.ts` writes them for browsers and Node (`index.js`) and for Workers (`worker.js`). **Copy its two `bundle(...)` calls into `extras/api/build/join.ts`** rather than writing them again: the literal `new URL("...", import.meta.url)` for each file is what makes Vite and webpack take the packs along.

## Changes in `extras/api/src/forward.ts`

1. **Keep, in this order:** `checkText`, `checkClue` and `checkLimit`, then `parsePoint(text)`. Then hand the text to `packs`. It checks again itself: a `text` that isn't a string, options that aren't an object, `country: "FRA"` and a `near` outside the globe reject with a TypeError. Text over 300 characters and positions typed as numbers give null, so `parsePoint` has to come first.
2. **Remove `towns`, `codes`, `around` as far as search uses them, `decide`, `choose.ts` and `weights.ts`.** The packs hold areas and postcodes themselves. Phone numbers and dates typed alone give null in `packs/join` already, so `isOnlyNumbers` isn't needed in front. With it in front, a postcode typed without a country would be lost.
3. **Whole countries.** "Deutschland", "Siria" and "Japan" typed alone give the country (tried by hand in `build/odd.mjs`, not scored). If your areas tests need `bounds`, ask `areas.find(text, clue)` first and use its answer only when `kind` is `"country"`. Regions come from the packs, without bounds.
4. **`kind`.** `geocode()` here returns the six fields of PLAN.md and no `kind`. To get it, add `kind` to `toPlace` in `packs/join/geocoder.ts`: the packs' answers have `"town" | "area" | "postcode"`, and answers of the world package have none (they are towns).
5. **`near` and `country`** go straight through. Don't rank again with `extras/text`.
6. **`places(text)`** still needs `extras/text` over a package for the whole world. Its `create(package, data, index)` can take the `world.js` that ships here (forward/final at 2 MB). It loads 2 MB on its first call, and the loaded copy isn't shared with `packs/join`'s yet. To share it, give both the same `once(...)`.
7. **Timezones:** `zoneOfTown(hit)` with the answer, as today.

## Workers

`worker.js` can't hold the packs, so it needs one setting, `GEOCODELM`. `packs/NOTES.md` has the three forms. Without it, every call rejects with an error that says what to set. If the public package keeps `extras/api`'s own `worker.js`, copy `load`, `kept` and `HELP` from `build.ts`. `kept` matters: it's what keeps a load alive when the request that started it is gone.

## Scorers

`open()` in `packs/join/dist/index.js` loads all 250 packs and answers without promises, as `bench/` needs. For `bench/score.ts` build with `world=forward/final/bench-2mb out=packs/join/bench/dist`. The release's world package holds the held-out names.
