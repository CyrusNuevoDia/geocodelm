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
- `packs/dist/` and `packs/sights/dist/` supply postcodes, small towns and landmarks. The builder uses the country pack reader in `packs/engine/` to enumerate town names.

The script builds in a temporary directory. It runs [52 smoke queries](smoke.js) in Node, a worker thread and an offline VM, checks the 9,400,000-byte gzip budget, then verifies both [SHA-256 hashes](checksums.txt) before replacing `dist/index.js` and `dist/model.bin`. Copy both files together to `workers/forward/dist/` because the reader and binary share a packed format.

## What fits

- Training places and aliases, GeoNames cities500 and countryInfo supply 199,321 canonical and 762,575 additional folded names. A banded lookup table maps each name to a point or a list of up to 12 alternatives. The model retains 129,931 points and 63,534 ambiguous keys. The largest 12,000 places have separate points. Smaller places can share a nearby point in their region.
- Country pack postcodes use delta streams with a checkpoint every 32 records. UAE Makani identifiers use a spatial grid and explicit outliers. The reader distinguishes a leading house number from a postal prefix and weighs regional hints, script, spelling and agreement with nearby towns.
- The sight index stores 1,018,003 name fingerprints for 257,955 points. It trades less visited sights for more aliases and uses 18-bit point IDs. Sights retain 1/125-degree spacing. Additional villages in Croatia, Estonia, Luxembourg, New Zealand, Norway, Serbia and Slovenia share 0.1-degree cells within each country. A fingerprint has one winner, so aliases and homonyms can collide.
