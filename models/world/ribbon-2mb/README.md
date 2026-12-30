# Ribbon world geocoder

The standalone runtime and model must fit in 2,000,000 bytes with Brotli quality 11. Run `node size.js` after a build to check the total. Ribbon filters index place names and 280,000 aliases without WebAssembly. A four-letter spelling filter limits the search for names with up to two edits.

```js
import { open } from "./dist/index.js"

const world = await open()
const hit = world.forward("Paris, TX")
```

`forward(text)` returns `{ name, region, country, lat, lng, confidence }` or `null` synchronously. An unknown region is an empty string. The caller chooses the confidence cutoff.

`inspect(text)` adds `exact`, `full` and `source` to a match. An edit or alias always clears `exact`, even when the model verifies the correction. The joiner uses `romanize(text, limit)` and `variants(text, limit)` to try alternative spellings against country packs.

The SDK calls `await create({ "model.bin": buffer })` with a decompressed `ArrayBuffer`. Keep the buffer attached for the lifetime of the engine because its lookup tables use views into those bytes.

Run `./rebuild.sh` with Node 24 and `shasum`. It uses the frozen weights here, `datasets/train/{places,aliases}.jsonl`, GeoNames `cities500.txt` and `countryInfo.txt`, and the built assets in `models/countries/dist` and `models/landmarks/dist`. It stages the generated tables locally, checks both loading paths and verifies [the hashes](checksums.txt) before replacing `dist/`.
