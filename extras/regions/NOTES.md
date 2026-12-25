# Regional addresses

First version due 15:55. Until then, this is the contract the two halves are built to.

`open(bytes)` gives `read(text)` and `rewrite(text)`:

- `read(text)`: a list, best first, of `{ name, region, country, lat, lng, kind, confidence, start, end }`, empty when there's nothing to add. `kind` is `"region"` for a first-level region and `"town"` for everything below. `confidence` is the chance that the answer is within 25 km. `start` and `end` are positions in the text as given.
- `rewrite(text)`: other, simpler searches for the forward package, best first.

Each half has `src/index.ts` with the same `open(bytes)`, and `dist/small.bin` and `dist/large.bin` (not compressed). `extras/regions/east/build/join.ts` puts the two halves' files of a size into one, `extras/regions/dist/small.bin` and `large.bin`, and `extras/regions/index.ts` splits it again and merges the two lists by confidence. A half whose file is missing counts as empty.
