# packs/join

What callers see, the scores and the costs are in [`packs/NOTES.md`](../NOTES.md). This page is for whoever changes the join.

## After a new router or new packs

Fit the weights again, then build and score, in one line:

```sh
cloud/run cpu=16 memory=48 minutes=8 note=join-packs -- 'node packs/join/build/collect.ts && node --max-old-space-size=16000 packs/join/build/fit.ts world=1 write' && cloud/get data/packs/join-packs/weights.ts && cp data/packs/join-packs/weights.ts packs/join/weights.ts && cloud/run cpu=16 memory=56 minutes=10 note=join-packs -- packs/join/build/all.sh scores
```

`collect.ts` asks the router, the packs and the world package each of the 32,924 tuning searches of the router, `fit.ts` fits on what they said. The two halves were each run on 24 December, the whole line wasn't. For new packs alone the weights can stay: run `all.sh scores`. `all.sh costs` measures downloads, memory and the three engines.

## How a search goes

1. `marks.ts` looks for a country in the text: its name in 14 languages, and in 57 more when the search is in their script (from `Intl`, no download), a state or province at the end, or the name of a city of 100,000 people or more (`cities.bin`, 25 KB). A country found this way is always asked.
2. The router adds countries until their chances reach 0.8, three at most.
3. Their packs answer, and `choose.ts` picks with the weights `ALONE`.
4. Below a confidence of 0.9, or when a pack couldn't be loaded, the world package answers too, the pack of its country is opened, and the weights `BOTH` pick.
5. Below 0.2 the answer is null.
6. After each of these choices `sights.ts` weighs the sights that the search names against the best town, see [`packs/sights/NOTES.md`](../sights/NOTES.md). A sight can bring in up to two countries the router didn't think of.
7. If a text with commas is still under 0.7, it's asked again without its first part, then without two, up to six. A shorter answer counts for 0.8 of its confidence, so the whole text wins when it's any good. This finds "Klinik Eppendorf, Martinistr. 52, Hamburg" when the first part misleads. On older tuning searches without a country it gains 44 addresses and loses 4, but on names it gains 7 and loses 15: when a village isn't known, what is left may be its state ("Racine, Quebec, Canada") or a short code ("One Arm Point, WA" gives Wa in Ghana).

A search that is only a country's name goes to the router and the packs in English, because they know few of the other languages.

With `country` given, that pack answers alone, in its own order. The router and the world package aren't loaded.

## Things that surprised us

- An answer must not depend on what was searched before. The second files of the USA, India and Russia were used whenever an earlier search had left them in memory, which changed 3 of 1,830 answers. `sighted()` now uses only what its own search asked for, and `cloud/try/cold.ts` checks it.
- A pack's order is better than its confidences. Sorting by confidence cost 0.8 points, so `odds()` never lets a later answer pass an earlier one.
- The weights were fitted before `marks.ts` existed, so the choice doesn't know that a country was named.
- `DecompressionStream` can't be made while a Worker starts, so `files.ts` decides between brotli and gzip on the first load.
- The router reads its bar for "no place" when it opens. `geocoder.ts` opens it six times over the same bytes with other bars, because how many bars a text passes says more than one yes or no.
- `bench/score.ts dev` may only be asked of `packs/join/bench`, whose world package never saw the held-out names.
