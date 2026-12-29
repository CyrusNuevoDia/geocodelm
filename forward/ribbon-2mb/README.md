# Ribbon world geocoder

The standalone runtime and model total 1,999,401 bytes with Brotli quality 11. The ribbon filters look up place names and aliases without WebAssembly.

```js
import { open } from "./dist/index.js"

const world = await open()
const hit = world.forward("Paris, TX")
```

`forward(text)` returns `{ name, region, country, lat, lng, confidence }` or `null` synchronously. An unknown region is an empty string. The caller chooses the confidence cutoff.

The SDK calls `await create({ "model.bin": buffer })` with a decompressed `ArrayBuffer`. Keep the buffer attached for the lifetime of the engine because its lookup tables use views into those bytes.

Run `./rebuild.sh` with Node 24 and `shasum`. It uses the frozen weights here, `data/train/{places,aliases}.jsonl`, GeoNames `cities500.txt` and `countryInfo.txt`, and the built assets in `packs/dist` and `packs/sights/dist`. It stages the generated tables locally, checks both loading paths and verifies [the hashes](checksums.txt) before replacing `dist/`.
