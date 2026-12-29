# Astra-CFPro-9MB

This is the forward engine for the [standalone Cloudflare Worker](../../workers/README.md). It resolves a query to a locality, postal area or landmark. A house number doesn't imply rooftop precision.

In Node 24, load the model once and reuse it.

```js
import { open } from "./dist/index.js"
const geocoder = await open()
const hit = geocoder.forward("221B Baker Street, London")
```

With an embedded ArrayBuffer or Uint8Array, call the synchronous `create({ "model.bin": bytes })` or `await open(bytes)`. Only the no-argument Node loader reads a file.

## Rebuild

Run `./rebuild.sh` with Node 24 and `shasum`. It uses the frozen weights and rules in `net.json`, `roman.json` and `rules.json`, plus these repository inputs.

- `data/train/places.jsonl` and `data/train/aliases.jsonl` supply place names.
- `data/geonames/cities500.txt` and `data/geonames/countryInfo.txt` supply cities and country metadata.
- `packs/dist/` and `packs/sights/dist/` supply postcodes and landmarks.

The script builds in a temporary directory. It runs [46 smoke queries](smoke.js) in Node, a worker thread and an offline VM, then verifies both [SHA-256 hashes](checksums.txt) before replacing `dist/index.js` and `dist/model.bin`.

## What fits

- Training places and aliases, GeoNames cities500 and countryInfo supply 199,321 canonical and 762,575 additional folded names. A banded lookup table maps each name to a point or a list of up to 12 alternatives. The model retains 129,931 points and 63,534 ambiguous keys. The largest 12,000 places have separate points. Smaller places can share a nearby point in their region.
- Country pack postcodes use delta streams with a checkpoint every 32 records. UAE Makani identifiers use a spatial grid and explicit outliers. The reader distinguishes a leading house number from a postal prefix and weighs regional hints, script, spelling and agreement with nearby towns.
- The sight index stores 893,500 name fingerprints for 433,372 points. It separates high and low coordinate bytes and keeps a sample every 32 points. The grid spacing is 1/125 degree. A fingerprint has one winner, so aliases and homonyms can collide.
