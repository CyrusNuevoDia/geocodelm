# Plan and results ledger

Working notes for the build of 2026-12-24. Time limit: 19:00. From 17:30, only final scores, timings, the chart and the demo.

## Goal

Two packages, forward (text to place) and reverse (coordinates to place), each built around an encoder we train ourselves, at 1, 2, 5 and 10 MB. The size counts everything shipped, compressed. Both run in a browser and in Cloudflare Workers (1 s startup, no CPU limit to design for).

Target: beat Photon and Nominatim on the held real searches (bench/outside.ts --held) with 5 MB and no server. Set 11:21, before any package was scored on them:

| Held searches | Forward (384) | Reverse (57) |
|---|---|---|
| Nominatim | 342 (89.1%) | 52 |
| Photon | 337 (87.8%) | 51 |
| Our baseline, no model | 261 (68.0%) | 42 |

## Rules

- Beside every encoder goes the best package without one, at the same size. Say plainly where the encoder loses.
- Forward trains on `data/train` only. The raw GeoNames file holds the held-out aliases, and so might Overture's names, so neither may reach forward training.
- `--held` searches and the final test are scored once per finished package, by the coordinator, never by whoever built it.
- One training run on the GPU at a time: `lockf -k data/gpu.lock <command>`.
- Reverse weights learn from Overture (ODbL), so plan to release them under ODbL.
- Nothing is pushed, published or deployed.

## Since 14:10: all computing on Modal, and a ten times larger test

The owner's orders: nothing of ours may use this Mac's CPU or GPU, the Modal budget is $500 in the `fondo` workspace, and the test set grows tenfold.

**Running things.** `cloud/run [gpu=A100] [cpu=4] [memory=16] [minutes=10] [note=...] -- '<command>'` runs a command for this repo on Modal and prints its output. Read the top of `cloud/run.py`: `data/` and every `work` and `dist` folder live on a shared volume there, the code is what's on disk here, and results come back with `cloud/get <path>`. It keeps the ledger and refuses jobs past $470. Here, only read and edit files and start jobs. No `node`, `python`, `bun` or compiler runs on this Mac beyond a second or two.

- Start independent jobs side by side. Each gets its own machine, so nothing queues and there's no GPU lock.
- Set `minutes` to about twice what you expect. It's the kill switch and the reserved cost.
- Prefer CPU jobs. Use a GPU only for training or scoring many vectors, and pick the type by measured cost per step.
- Two jobs must not write the same file. Files written by one job appear in jobs started after it ends.
- Touch nothing else in the workspace: no other app, volume or environment.

**What we know at 14:10**

| Dev benchmark, forwardMean | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| Table, no model | 70.3 | 82.0 | 88.9 | 88.9 (4,003 KB) |
| Encoder with rules and memory | | | 89.3 | 91.0 (5,787 KB) |
| Both (13:52 build), scored with `bench/score.ts` at 14:28 | | | | 93.1 |

The target of 92.8 is met on dev, which we tune on. Only the sealed test settles it. Of the 6.9 points still lost, 4.1 are other names in Latin letters that training never saw, and 1.8 are the same in other scripts.

| Reverse dev, headline | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| Table, no model | 97.9 | 98.9 | 99.5 | 99.6 |
| Encoder | 97.8 | 98.9 | 99.5 | scoring too slow to finish |

- **Reverse has reached its target**, and the encoder only ties the table. No more reverse training. What's left there is startup and speed.
- **Two identical training runs differed by 2.4 points** on the lab's `mean`, and by 0.3 to 0.6 on `read` and `latin found`. One run per change can't show a gain. Compare several seeds per side, and judge on the steadier columns.
- **GeoNames' full list** (`data/geonames-all`, 5,235,436 settlements, 2,936,761 different names, 2,402,573 names used once) has 28 of the 34 places missing from cities500 on the tuning half, counted within 25 km. Only 15 of those have a name nobody else has, so 28 is an upper bound.
- **Which of those places to keep is decided now, before any score:** first names borne by one settlement only, because a shared name can't be answered anyway, then the rest, each in the order of a fixed hash. No country or language is favoured, because the test's villages are all German and picking countries would be fitting the test. Abandoned, destroyed and historical places (PPLQ, PPLW, PPLH, PPLCH) stay out. In benchmark builds, anything cities500 knows within 25 km under any of its names is left out, for both the main and the other names, because it could be a held-out name.
- **Workers limits:** 128 MB of memory, 1 s to start, 10 MB compressed. On the busy Mac reverse/table took 6.1 s to start at 10 MB and 1.1 s at 5 MB, and forward/table 1.3 s at 5 MB. The encoder used 117 MB once open.

**More capability, asked for at 14:20.** Tried by hand on 33 inputs, the combined package (13:52 build) reads misspellings, whole street addresses, old names and the five scripts tried (Latin, Chinese characters, Arabic, Cyrillic, Korean). On `bench/blanks.ts`, tuning half, it still answers 24.6% of non-places (57 of 232), against 32.8% for the table and 44.8% for the encoder, and finds 97.1% of the real places there (100 of 103). On the 441 tuning searches it gets 375. What no package can do yet, and who adds it, in `extras/`:

| Ability | Today | Wanted | Folder |
|---|---|---|---|
| Countries and regions as answers | "Bavaria" gives Munich, "Deutschland" gives Berlin | the area itself: `kind: "region"` or `"country"`, its middle and extent | `extras/areas` |
| Coordinates typed as text | "48.8566, 2.3522" gives Richmond | read them, in the usual notations | `extras/areas` |
| Several places in one text | "flight from Oslo to Lima" gives Oslo only | every place with its position in the text | `extras/text` |
| Shared names | "Columbia" gives one answer | a ranked list, and `near` or `country` to settle it | `extras/text` |
| Time zones | none | the IANA zone for every answer, both directions | `extras/zones` |
| Postcodes | "90210" and "SW1A 1AA" give nothing | the town, with `kind: "postcode"`, and a ranked list where several countries use the same digits | `extras/postcodes` |

These modules wrap a finished package and never change its files, so `forward/both`, the assembler and the auditors carry on as planned. **Postcodes were approved at 14:27** and have their own two engineers, a tester and a builder, due at 16:15. The data is `data/geonames-postcodes/allCountries.txt` on the volume (GeoNames, CC BY 4.0, sha256 of the zip 76c7a329ba8495ac47480e4d2ec0c7be4da4cdbc4e519e6e17424621a9776f6a). Whoever builds `extras/api` includes `extras/postcodes` too, if its NOTES.md is there by 16:15, and leaves a place for it if not. `postcode` is a fifth value of `kind`.

`extras/api` joins them to any forward and reverse `dist` with one command, and the coordinator runs it on the final packages.

**Every reverse table has wrong strips, found 14:40.** Whole strips of the map 0.2 degrees thick get the wrong country. The cause, the fix and a test are in `reverse/table/WRONG-STRIPS.md`. Whoever owns `reverse/table` fixes it before the final packages, and `audit-reverse` runs `cloud/try/streaks.ts` on all four sizes and checks `reverse/encoder` for the same fault. The benchmark barely shows it, because it samples few points at sea and in empty country.

**The owner's decisions at 14:46. They override a task's wording where the two differ.**

1. **The public functions are `geocode()` and `reverseGeocode()`**, not `forward()` and `reverse()`. So `extras/api` offers `geocode(text, { near, country })`, `candidates(...)`, `places(...)` and `reverseGeocode(lat, lng)`, and so do its types, notes and examples. The packages underneath and the test scripts keep their present method names while people are working in them. The coordinator renames those in one go after the final packages are built, so don't rename them yourself.
   **There is no `open()` for callers** (the owner, 15:30: "i want `await geocode(...)` and `await reverseGeocode(...)`"). This overrides every mention of an opened geocoder in a task's wording:
   ```ts
   import { geocode, reverseGeocode } from "geocodelm"
   await geocode("San Fransisco CA")
   await reverseGeocode(35.6595, 139.7005)
   ```
   All public functions are async module exports, `candidates` and `places` included. The first call loads the data and later calls reuse it. Each direction loads only its own files, so a page that only calls `geocode` never downloads the reverse data. Calls made at the same time share one load, and a load that failed is tried again by the next call. It has to work with no setup in browsers, Node and Workers, so `extras/api` settles how each one finds its files. `open()` and `create(files)` stay inside the packages for the test scripts.

   **What they return** (settled 15:25, after the owner asked to see it): a promise of `Place | null`, and of `Place[]` from `candidates` and `places`.
   ```ts
   type Place = {
     name: string
     region: string | null
     country: string
     lat: number
     lng: number
     confidence: number
   }
   ```
   Both functions return the same shape. `lat` and `lng` are the middle of the place and have 4 decimals, `confidence` has 2. A missing region is `null`, not `""`. There is no `city`, because it only repeats `name`. `kind`, `timezone` and `bounds` join this type when their parts are good enough, and `places` adds `start`, `end` and `text`. `extras/api` rounds and shapes the answers in one place. `page/index.html` shows this type, so tell the coordinator if it has to change. The reverse package's confidence is 0.98 for every answer today, even 180 km from the town in the Sahara: `reverse-final` makes it say something, or it is left out of reverse answers.
2. **More villages.** Give the village store as much room as the scores allow at 5 and 10 MB. Look names up in local scripts too, not only in Latin letters: 15,431 of China's 16,056 towns and 2,072 of Japan's 2,190 in cities500 carry one. The rule for which villages to keep stays as it is.
3. **Better coverage of China, Japan, Australia, Canada, Latin America and Europe.** A regional team started at 14:50. It owns `extras/regions` (reading addresses the way each country writes them, and districts and other areas that cities500 lacks) and `reverse/final` (the reverse packages at four sizes, with the wrong strips fixed, tiny areas right and better coverage in those regions). `reverse/final` starts from whatever `reverse/table` has when `runtime` is done with it. `audit-reverse` audits `reverse/final` if it's there.
4. **Fix the weak spots**: answers to things that aren't places (24.6% on the tuning blanks, target under 5%), unseen names, the wrong strips, tiny areas.

`extras/api` includes `extras/regions` as it does the other parts, if its NOTES.md is there by 16:20, and leaves a place for it if not.

**Unseen names: the loss is in ranking, measured 14:51** with `cloud/try/unseen.ts`, on validation names of half A and the trial package `v3fit`, which never stored them (2,000 drawn evenly, 2,000 by population, Latin letters).

| Why the name is hard | Share | Right first | In the list | Points lost |
|---|---|---|---|---|
| All | 100 / 100 | 68.8 / 74.5 | 86.0 / 89.2 | 31.3 / 25.4 |
| Romanised from a stored name ("yao zi shi", Choshi) | 39 / 42 | 83.5 / 85.0 | 95.5 / 96.5 | 6.5 / 6.3 |
| One or two letters off a stored name | 28 / 29 | 81.0 / 84.2 | 95.8 / 97.6 | 5.4 / 4.6 |
| Somewhat like a stored name ("jie pu er", Jetpur) | 12 / 13 | 49.0 / 57.1 | 79.8 / 83.5 | 6.3 / 5.5 |
| A different word altogether ("kuttenplan", Chodová Planá) | 11 / 8 | 15.5 / 18.1 | 36.4 / 29.4 | 9.3 / 6.5 |
| Shares a word with a stored name | 8 / 8 | 59.6 / 69.3 | 83.9 / 89.3 | 3.3 / 2.3 |

(Each cell: even / by population.) What follows from it:
- **Choosing between candidates loses 17 points of 31 even and 15 of 25 by population. Finding them loses the rest.** So the reader and the judge come first: a stronger reader, harder wrong candidates taken from the package's own lists, more candidates read, and population and script as inputs. A bigger query encoder mostly helps the smaller part.
- Right place, wrong namesake is common: "a ling dun xian" found an Arlington, but the wrong one. Nobody can do better there than prefer the likelier town, so check that the judge does.
- "A different word" can't be guessed from its letters. Only storing the name helps, and release packages do store every name we have, so don't spend training on these. Count them apart, so that they don't hide a gain elsewhere.

**Better weights at 15:41.** `data/weights/5mb-second.pt`, same shape, 2,070 KB. `train` reports 93.9 on dev for the encoder's own package of 4,979 KB with a judge fitted for it (`forward/lab/work/packages/M0/fitted.json`), against 89.6 for a3 built the same way: unseen Latin names 71.8 / 82.0, other scripts 90.0 / 95.6 (even / by population). The coordinator is rebuilding that package to check it. Finals for all four sizes are due between 16:10 and 16:25.

**Checked at 15:50** (`cloud/try/check-encoder.sh M0`, kept in `data/check/M0`): 93.9 on dev at 4,979 KB is right. Real searches 380 of 441, about the same as before (375). But it answers 44.8% of non-places, where `forward/both/10mb` answers 24.6%, and the regional searches don't move: China 48, Japan 50, Australia 45, Canada 74, Latin America 64, Europe 64. So its cut-off needs work before it ships, and the regions need the packs.

- **both, 15:45:** use `5mb-second` in place of `5mb-first` for anything not built yet. The encoder alone at 5 MB now beats your 10 MB build of 13:52 (93.1), so compare with it at both sizes, and ship the simpler package wherever the joined one isn't clearly better.
- **router, 15:45:** this encoder reads misspelt and foreign names well and is ours. Consider its letter encoder, cut down, as your model, instead of training one from nothing.

**Final weights at 16:16:** `data/weights/{5mb,5mb-alike,10mb,2mb}`, with `1mb` to follow. `train` reports 94.5 on dev at 4,973 KB for 5mb, and 90.2 at 2,124 KB for 2mb with every place and no memory (`forward/table/2mb` gets 82.0). The coordinator is checking both.

**Training is finished, 16:27.** The 10mb weights bring nothing over the 5mb ones: 94.8 on dev for both in the encoder's own package, at 8,517 and 5,757 KB. So one net serves both sizes, as `forward/both/10mb` already does with 6,504 KB. **assemble:** leave the rest of the 10 MB empty unless something earns it on real searches without answering more non-places. Villages didn't (386 against 380 of 441, and non-places from 1.3 to 3.9%). `1mb` (379 KB) is there too: alone it scores 68.7 at 1 MB, below the plain table's 70.3, and 88.3 at 1,795 KB with every place.

**The world packages (`forward/both`), checked by the coordinator at 16:30** with `cloud/try/check-world.sh`. They agree with the builder's own figures.

| | Bytes after brotli | dev | Real searches, first set / all | Non-places answered, first / added set | Real places found, first / added | Real addresses, by address / by town |
|---|---|---|---|---|---|---|
| 1mb | 997005 | 73.7 | 81.9 / 62.3 | 2.6 / 23.7 | 90.3 / 91.1 | 67.5 / 40.2 |
| 2mb | 1995597 | 91 | 85.3 / 71.3 | 2.2 / 21.0 | 97.1 / 95.8 | 75.1 / 50.6 |
| 5mb | 4996865 | 94.3 | 86.2 / 73.2 | 1.7 / 21.4 | 98.1 / 96.4 | 76.3 / 50.1 |
| 10mb | 6502813 | 94.9 | 86.2 / 73.1 | 1.3 / 20.0 | 98.1 / 94.6 | 76.4 / 50.7 |

Quote the added set for non-places: the first set's misses were read while building.

**5mb checked at 16:22:** 94.5 at 4,972 KB is right (`data/check/F1.average`), 378 of 441 real searches, but 50.4% of non-places answered. `forward/both` reports the same nets with a judge that cuts that to 1 to 3% on the first set of blanks and 20 to 24% on the added set. Its misses on the first set were read, so the added set is the number to quote. The coordinator is checking all four sizes.

**2mb checked at 16:20:** 90.1 on dev at 2,124 KB is right (`data/check/Z7a.average`), and real searches are 376 of 441, level with the 10 MB package. But it answers 48.7% of non-places.

- **both, 16:20:** build with `5mb` and with `5mb-alike`, and keep the better one. By `train`'s measurement, `5mb`'s reader never met places spelled like the query as wrong candidates: with 8 of those added it falls from 91.9 to 84.4, `5mb-alike` only from 91.6 to 91.4. Your list puts exactly such places in front of the reader.
- **assemble:** at 2 MB the encoder now looks clearly better than the table. It is 124 KB too big: save that elsewhere, not by dropping small places (leaving out those under 500 people costs 4.9 points). Non-places answered must come down at every size before anything ships.

**Guessed names are worth storing, measured 15:01.** `train` had a small language model write other names each place might have, from the training names alone: 405,015 of them in `data/weights/names.tsv` (id, times written, 1 if romanised, text). `cloud/try/guessed.ts` tried them as a plain lookup beside `forward/both/10mb` on dev, leaving out the 18,128 that are already a real name of some place:

| Dev, even / by population | Now | With every guess | Only those written 3+ times, or romanised |
|---|---|---|---|
| Unseen, Latin letters | 68.6 / 78.4 | 76.8 / 80.6 | 76.6 / 80.8 |
| Unseen, other scripts | 84.2 / 93.0 | 87.4 / 93.2 | 86.4 / 93.6 |
| Typos | 94.8 / 97.4 | 94.6 / 97.2 | 94.8 / 97.2 |
| Invented names answered | 2.5 | 2.8 | 2.7 |

A guess that matches is right about 97% of the time, so it may win even over a confident answer. The shorter list (213,051 names) keeps nearly all of the gain. `both` stores it in the memory of other names, or in the village store's format, whichever is smaller, as one more input to the judge, and fits the judge with it there.

**One caution.** A release package already stores every real name, so guesses help it only with names GeoNames doesn't have, and this test can't show how much. In release packages, real villages and local names come first and guesses get what is left. Decide with the real searches, and say in the report how much of the benchmark's gain comes from guesses.

**Notes from the coordinator to people at work, 15:05.** `cloud/run` points to these when it starts a job.

- **both:** Store the guessed names as described above, the shorter list, in whichever store is smaller, with their own input to the judge, and refit the judge with it there. In release packages real villages and local names come first. Report how much of the benchmark's gain is due to guesses. Under 5% of non-places answered is a decision of the owner's, not a wish.
- **train:** The reader comes first, as you found: more pairs a step, harder wrong candidates from the package's own lists, more candidates read, population as an input. The package will store your guesses, so judge weights on the unseen names that no guess matches as well as on all of them, or the two gains get counted twice. Keep the 15:40 delivery. If it's cheap, make the next guesses cover local scripts for China and Japan.
- **villages:** Find villages by their names in local scripts too, and report the bytes that costs and the names it adds. Show what the store finds at 3, 5 and 7 MB inside a 10 MB package, so that the assembler can choose. Write down how to build a second store from a plain list of names and positions, because `both` may use it for guesses.
- **runtime:** Fix the wrong strips in `reverse/table/src/locate.h` while you're in that file (`reverse/table/WRONG-STRIPS.md`), and check that your runs of segments keep them fixed. Finish the reader and the file format first and say in `reverse/table/NOTES.md` when they're final. `reverse-final` packs the four sizes from your source, so you needn't.

**New weights at 15:17.** `data/weights/5mb-first.pt` has the old shape and size, so it runs in the present engine. By `train`'s own measurement the model alone reads 88.9 on both validation halves, against 78.5 for a3. Half B played no part in choosing it. No package has been scored with it yet.

- **both, 15:20:** Build 5 MB and 10 MB with `release.sh` on these weights now, in place of a3, and put the dev, outside and blanks scores in `forward/both/NOTES.md`, paired against the same build with a3. The guessed names come next, scored apart, so that we know what each of the two earns. Better weights (`5mb`, `10mb`, `2mb`) follow at about 16:15.
- **train, 15:20:** `both` has been told. Your cap is still $230, reserved time included: end runs that are clearly losing, and leave the last $30 for the final weights.

## Country packs and a router (the owner, 15:32)

"each country is ≤1MB, and we can have a 'router' that routes to the right one", "each one is like ≥98% accurate". This is now the main design for `geocode()`. It replaces `extras/regions`: its two builders were stopped at 15:36, and their word lists, region codes and build scripts in `extras/regions/{east,west}` are there to be copied. The one-package-for-the-world builds go on, as the fallback when a pack can't be loaded.

**Why it should work**, measured 15:27 to 15:33 on the tuning half of `extras/regions/test` (`cloud/try/ceiling.py`, mean over kinds):

| | forward/both, 10 MB | Crude rule, country given | Right place is in the country's data |
|---|---|---|---|
| China | 50.3 | 89.0 | 97.2 |
| Japan | 48.3 | 94.3 | 97.4 |
| Australia | 44.3 | 88.3 | 98.2 |
| Canada | 73.8 | 95.2 | 98.7 |
| Latin America | 65.4 | 89.7 | 98.2 |
| Europe | 62.5 | 96.7 | 99.3 |

- The crude rule takes the place whose name, together with the areas around it that the search also names, covers most of the search. Then the larger one.
- The data is GeoNames' settlements and administrative areas (class A, ADM1 to ADM4) plus the postcode file, for one country at a time. Keeping only 200,000 settlements in China and Mexico costs 0.1 points at most. 241 of 248 countries have fewer than 100,000.
- The last column isn't a hard limit. Kana, and pinyin run together or split, are the main things missing there.

**Can the country be found from the search alone?** Measured 15:35 on every third tuning row, with a stand-in that asks all 248 countries' full data and lets the best cover win (`cloud/try/ceiling.py ... route`):

| | Right country first | Among the first three | Right place, country not given |
|---|---|---|---|
| China | 99.1 | 99.1 | 94.3 |
| Japan | 97.9 | 100.0 | 95.0 |
| Australia | 95.7 | 95.7 | 89.4 |
| Canada | 92.3 | 96.5 | 89.4 |
| Latin America | 97.5 | 99.2 | 86.8 |
| Europe | 96.8 | 98.8 | 95.0 |

It has far more data than a 1 MB router, no fitted weights and no model, and each row rests on 82 to 295 searches. Canada and Australia are the hard ones, because they share their names with Britain and the USA.

**What this can't show.** The test's truth comes partly from the same files the packs hold, so a high score there mostly means "stored and read correctly". Report rows by `source`, with rows written by hand and rows from Overture outlines apart, and report `bench/outside.ts` searches by country as the outside judge. With 250 to 900 searches a region, the ranges are several points wide.

**The outside judge is here: real addresses** (15:50, the owner allowed the download for testing only). `packs/judge/README.md` explains it: 16,273 tuning searches in 38 countries, and 50,215 sealed ones for `attack` alone.

```sh
node packs/judge/score.ts <module or folder> --given --country=US [--misses]
```

**Where we start, 15:52**, tuning addresses, mean over 37 countries: forward/both at 10 MB 76.1 by address and 50.2 by town, forward/table at 5 MB 71.7 and 47.5, the encoder's 5 MB package 74.3 and 49.7. The crude rule with the country given gets **95.9** (first 100 searches a country, mean over kinds), and 21 countries are at 98 or more already. Below 98:

| Country | forward/both, country not given | Crude rule, country given |
|---|---|---|
| MX | 84.7 | 66.3 |
| BR | 90.0 | 79.4 |
| HK | 97.7 | 87.6 |
| IT | 82.3 | 91.4 |
| RS | 47.7 | 91.6 |
| UY | 68.0 | 91.8 |
| US | 88.7 | 91.9 |
| NZ | 74.0 | 92.0 |
| CL | 91.3 | 93.3 |
| JP | 5.7 | 93.8 |
| DE | 91.0 | 94.7 |
| EE | 59.7 | 95.1 |
| ES | 88.0 | 96.6 |
| CO | 97.7 | 96.9 |
| NO | 65.3 | 97.2 |
| FR | 83.0 | 97.7 |

The right place is in the country's data for 97 to 100% of searches, so these are mistakes in reading and choosing, not gaps. In Mexico and Brazil, look first at streets, dates and numbers that are also names of towns.

- **Everyone building packs:** this is the score that counts most for the 98%, because its truth isn't in your data. Report it for each of your countries, by address and by town, beside the regional test. It has no China, United Kingdom, India, Korea, Argentina, Russia, Ukraine, Turkey or Greece.
- **attack:** run `--sealed` once with the country given and once without, on the finished packs.
- **Nothing from Overture's addresses may go into a pack, a router or training data:** not names, not postcodes, not positions. Learn from the misses in general terms, and don't open `data/addresses` directly.

**Country packs checked by the coordinator at 17:29, and a second round.** With the country given, `packs/dist` gets 99.2% by address and 97.6% by town on the address judge's tuning half (37 countries; `packs/engine/given.ts`), and no pack is over 1,000,000 bytes. The router is now what costs most: right country first 92.9%, in three 97.5%.

- **attack-packs: hold the sealed run (`packs/judge/score.ts --sealed`) and the held halves until `packs/dist/FROZEN` is on the volume.** The coordinator writes it by 18:30 at the latest (moved at 18:03, new router and packs are going in). Attack with your own searches first. If the file isn't there at 18:30, go ahead and say which router and packs you scored.
- **`router-again` and `more-names` work until 18:05** on a second router, and on the packs of India, Indonesia and other countries whose big cities lack their foreign names. They write to `data/packs/again/`, never to `packs/dist`. The coordinator copies what passes.
- **join-packs:** carry on with the router and packs as they are. Write in `packs/join/NOTES.md` how to fit the weights again after a new router, in one command.

**Two repairs under way since 17:38, due 18:20.** `reverse-names` gives cities their own names back in `reverse/final` (Cairns says Parramatta Park, Huddersfield says Kirklees, Zhengzhou a subdistrict). `region-names` makes packs name regions as `reverse/final` and the world package do (Toscana or Tuscany), without changing any other answer; it works on finished packs, those of `more-names` included.

**The first joined `geocode()`, scored by the coordinator at 17:39, no country given** (`packs/join/dist` as it lay on the volume, `cloud/try/check-join.sh packs/join addresses`): **96.7% by address and 93.1% by town** on the address judge's tuning half, mean over 37 countries. The 10 MB world package gets 76.4 and 50.7 there, the packs with the country given 99.2 and 97.6. What the router costs is mostly neighbours: Serbia 68.3, New Zealand 87.7, Uruguay 91.7, Luxembourg and Switzerland 92.0, Slovakia 94.3. The form that suffers most is "town and region", 92.1.

The same build on the rest, 17:44: 98.0% of the 3,000 largest cities by name alone (98.6% by population), 38 of 51 number traps, non-places answered 5.2% (first set) and 16.9% (added set), real places found 96.1 and 96.4%.

- **join-packs, router-again: a present name beats a former or foreign one.** Salvador gives San Salvador (0.91), Gold Coast gives Ghana (0.98), Kota gives Qatar (0.91), Stavropol gives Tolyatti (0.85), Kita gives Quito (0.98). In each, a large city bears exactly the name typed, and the answer only has it as an old or foreign name, or sounds like it. When any opened pack has a town whose main name is the text, letter for letter, it should beat another country's place that doesn't, unless that one is far larger. That needs the right country opened: the world package's list, or the router's names, has to offer it.
- Shinagawa and Minato are right in Tokyo: the truth in `cities.ts` has GeoNames' mistake there. Many of the Chinese misses are two places of one name. So 98.0 is a little low.

**Region names pass, checked 17:48.** `data/packs/again/named` holds all 250 packs with the region names that `reverse/final` uses. On 16,193 tuning searches with the country given, no answer moved, no confidence changed and one name did; the address judge stays at 99.2 and 97.6; the largest pack is 999,846 bytes. The coordinator will copy them to `packs/dist` once `join-packs` has reported. **join-packs:** wrap `openPack` with `withRegions` from `packs/names/asia.ts`, which Korea, Hong Kong, Macau and Taiwan need.

**The first new router passes too.** `data/packs/again/router-1mb.bin` (994,871 bytes): right country first / in two / in three on the address judge 94.8 / 97.7 / 98.4 (from 92.9 / 96.4 / 97.5), and 44 of 47 traps, where the other three are airport codes it gets right. Still weak: Serbia 61 first, Luxembourg 73, Uruguay 79, New Zealand 81.

**Audits of the world packages and of reverse, read 17:55.** No leaks found. These are the sealed and held numbers to quote:

| | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| Forward, sealed (90,000 searches), with the model | 74.2 | 91.2 | 95.4 | 95.8 |
| The same, table without a model | 71.1 | 82.1 | 88.9 | 88.8 |
| Held real searches right, of 1,222 (Photon 1,040, Nominatim 872) | 995 | 1,064 | 1,069 | 1,063 |
| Held non-places answered, added set | 24.8 | 21.9 | 28.1 | 25.8 |
| Reverse, held (40,000 points), `reverse/final` | 98.3 | 99.4 | 99.8 | 99.9 |

- The world package and Photon can't be told apart row by row from 2 MB up; the 1 MB one loses to it. On plain city searches both services are ahead (292 and 290 of 318, ours 264 to 270).
- Reverse is scored against the Overture borders it was made from, so 99.8 says how well the map was copied, not whether the map is right. About one city in ten of 100,000 or more answers with a district's name at its centre (`reverse-names` is on it).
- **For the final package:** `reverse/final`, not the encoder, which calls 5 to 7% of open sea land and doesn't open in a browser. `reverseGeocode` gives `match` ("inside", "near", "region") and no `confidence`, which takes two or three values and says nothing about one answer. 10 MB opens in 0.7 to 1.2 s in workerd, so 5 MB is the largest for Workers. A few hundred towns have their centre at 0,0: give back the point that was asked instead.
- **join-packs:** a French address with a post office box ("120, rue de Villars BP 50213 59220 Denain") must not take the box number for the postcode.

**What ships, decided 17:35 after the attack on `extras/api`.** The package is `geocode()` from `packs/join` and `reverseGeocode()` from `reverse/final`, and nothing else. `extras/{api,areas,text,postcodes,zones,regions}` stay out: `places()` answers 18.8% of held texts that name no place and misses "Berlin is lovely in spring", and joined without postcodes the extras win 2 real searches and lose 8. `extras/regions/test` stays as a test.

**join-packs, please make sure of these in `geocode()`; the attack found them in `extras/api`:**
1. Naming the country must not make junk look certain ("asdfgh" in DE gave Saffig at 1.0).
2. A limit on length: text over 300 characters gives null at once. Long Japanese text and "Paris " 100,000 times ran past 300 s or overflowed the stack.
3. `null` where the confidence is under the cut-off, since the type promises `Place | null`.
4. Province or prefecture with a city (北海道札幌市, 广东省深圳市) without the country given.
5. Country names in other languages ("Siria", "Suiza") name the country, not a city that sounds like it.
6. `geocode("Paris", null)` and `geocode("London", "CA")` fail with a clear TypeError.
7. Typed coordinates ("48.8566, 2.3522") aren't handled by `geocode()`: they go to `reverseGeocode`. Digits with signs and dots alone give null.

8. **Blocks a release: large cities typed by name alone.** With the router and packs, San Francisco and San Jose go to the Philippines, Gold Coast to Ghana, Manchester to New Hampshire, Florence to South Carolina, La Paz to Mexico. `node packs/judge/cities.ts <module>` asks the 3,000 largest cities and lists the misses by size. When the world package knows exactly this name with a confidence of 0.9 or more, letting it choose the country repaired most of them for 1 to 6 lost searches of 884 in Europe and none elsewhere (`attack-regions`). **router-again:** the same check applies to you.
9. When the router is silent, ask the world package: "番禺" and "SW1A 1AA" get nothing today, though their packs know them.
   The yardstick: the world package alone gets 99.6% of those 3,000 cities at 1 MB and 99.1% at 2 MB. At 2 MB it puts Islamabad in Chattogram and Cancún in Changchun, both at 1.00, so for bare city names the 1 MB one is the better partner.
10. Tokyo's wards: the world package puts Shinagawa and 品川区 in a village in Ehime, because GeoNames gives villages 1852139 and 1852383 the wards' populations. The pack is right, so an exact name in the pack should win there.

SGN, MRS and PTA in `packs/judge/traps.ts` are airport codes, and the router's VN and ZA are right for two of them. Don't count these three as wrong.

**Notes of 16:15, for the pack builders and both joiners (`extras/api`, `packs/join`)**

- **Larger tests are ready.** Import `packs/test/rows.ts`, not the smaller `extras/regions/test/rows.ts`: 2,000 to 3,700 searches each for 12 countries. Puerto Rico's rows carry PR, and `country: "US"` should find them too.
- **`extras/areas` doesn't go in front of the town search.** With it there, dev towns fall from 94.6 to 86.9, and "New York" gives the state. A town that is known by exactly that name wins, and an area answers when no town does, or when the search says it means the area ("Bavaria", "State of New York"). Its coordinates, numbers and English country names are 99 to 100% right and can go first.
- **`extras/postcodes` doesn't ship, decided 16:33.** The attack on it found that any ten digits give Dubai (74%), any YYYYMMDD date gives Brazil, "John Smith 555-0199" gives Osaka, and "Cairo 11511" the Dominican Republic: in about 50 countries whose codes GeoNames lacks, it breaks 57% of right town answers. **`extras/api`: build without it.** Packs carry their own countries' postcodes, so postcode search comes with them.
- **What that attack means for packs and router.** (1) A postcode never overrules a town known by exactly that name when the two are more than 25 km apart. (2) China's, Brazil's and India's lists have large gaps: when a code isn't there, take the nearest code below it with the same first digits, and never leave the country the text or its script names. (3) Phone numbers, dates, order numbers and Unix times are no place. (4) A bare code's nearest town isn't its name (94043 is Mountain View, not San Jose), so prefer the name in the postcode file. (5) `node packs/judge/traps.ts <module | router.bin>` runs 51 such cases. Everyone may read them; they show faults and measure nothing.
- **router, join-packs, 16:36:** `x14x96` (1,038,695 bytes after brotli at quality 9) has 25 of 26 of those places' countries among its first three. The miss is "Athens 10557", where the USA gets 0.88 and Greece isn't listed: a five-digit code outweighs the name for a country whose codes GeoNames lacks. Of the texts that name no place it lets 14 of 22 through, among them 555-0199 (Japan 1.00), 20241105 (Syria 0.90), 241105 (China 0.96), "Client 75008" (France 0.90) and "Audi 80331". Teach it such texts as "no place": digits alone or beside a word that no list holds, dates, order numbers, phone numbers. A bare code should still pass when `country` is given.
- **`extras/text`** (several places in one text) is ready: 97.4% precision, 96.4% recall on tuning rows. **`extras/zones`** is ready: 98.5% near borders on held rows. Give `zoneOfPoint` the reverse function as its fourth argument.
- **Villages:** the packs hold their countries' villages, so `data/villages` is for the world package only. `release-local-5000.bin` also finds names in local scripts, but holds about a quarter fewer villages of Australia, Canada, Mexico and Brazil than the old 4 MB file. **Bundle `forward/both` again before giving it any file made since 15:35:** an older reader opens those without complaint and gives wrong places.
- **Villages people visit are missing from the world package's list.** Of 18 well-known small places typed in their own script (`cloud/try/villages.ts`), `release-local-5000` finds 6 and the old file 3. Some of the rest are held by the main package, but Magome (馬籠), Hongcun (宏村) and Kyoto's Ohara (大原) have a population of 0 in GeoNames, so they rank too low to fit. **asia, europe, latin, english:** check with places of your own that a pack holds such villages, above all where a country had to be cut (China).
- **`runtime` is done.** Every world package starts in under a second and fits 128 MB in workerd. `reverse/table` still has the wrong strips, which `reverse-final` fixes.

**What goes into a pack, fixed at 15:36 before any pack was scored.** All ADM1 to ADM4 areas and all postcodes first. Then settlements in this order until the pack is full: population, then seats of an area (PPLA and up), then number of other names, then GeoNames id. Names: the main name, the name in the country's own script, and other names as far as they fit. A pack is at most 1,000,000 bytes after brotli, all its files together. The code that all packs share isn't counted in a pack but is reported.

**The interface, so that everyone can start at once**
```ts
// packs/engine
openPack(bytes: ArrayBuffer): Pack
type Pack = { country: string; find(text: string, limit?: number): Found[] }   // best first
type Found = { name: string; region: string | null; country: string; lat: number; lng: number; kind: "town" | "area" | "postcode"
  confidence: number   // chance that this is right, given that the country is right. Comparable between packs.
  covered: number }    // share of the search's letters that this answer explains
// packs/router
openRouter(bytes: ArrayBuffer): { route(text: string, limit?: number): { country: string; probability: number }[] }  // empty for what isn't a place
```
Final files: `packs/dist/<ISO code>.bin`, `packs/dist/router.bin`. A caller may name the country (`geocode(text, { country: "JP" })`) and skip the router. Otherwise the router names one country, or up to three when it isn't sure, and the best answer of those packs wins. All packs together are larger than a Worker's 10 MB, so they are fetched one by one and old ones are let go to stay under 128 MB.

**Coordinator's slip:** at 15:25 I printed the first four rows of `east.jsonl` (Chinese province, city and district chains), which may include held rows. No rule comes from them.

**Schedule.** First versions by 15:45, new weights by 16:30, final packages by 17:20, audits until 18:00, everything written up by 18:45.

## The ceiling on real searches, found 12:52

No amount of training beats Nominatim on the held real searches with the places we have. Counted by a fixed rule (some place we hold is within reach of the answer, carries a name in the query, and has no bigger namesake), our lists can answer:

| | Tuning (426) | Held (384) |
|---|---|---|
| GeoNames cities500 alone | 370 | 331 |
| With the Overture villages | 379 | 340 (88.5%) |
| Nominatim, scored | see below | 342 |
| Photon, scored | see below | 337 |

The held column is totals only: no held search was listed, and decisions rest on the tuning column. The searches are asked bare in the original suite too ("Columbia" meaning Missouri), so the namesakes can't be fixed by reading more columns. 22 of the 426 are namesakes and 25 name places we don't have.

At 12:56 the loader was fixed: it had split quoted searches at their commas and skipped 24 typed addresses. The test now has 953 searches (503 tuning, 450 held) and the first 929 are unchanged, so counts above and below that say 426 or 384 are from before the fix. On the 15 new tuning addresses, which nobody had tuned on: baseline 0, table 14, packaged encoder 10.

Everyone on the same rows after the fix, scored 13:05. The packages are trials built with every GeoNames name, and the tuning half is the one we tune on, so only the held half can settle this:

| Tuning half, forward | All (441) | Place in GeoNames cities500 (383) | In neither list (25) | Bigger namesake (22) |
|---|---|---|---|---|
| Nominatim | 374 | 344 | 18 | 6 |
| Photon | 382 | 345 | 20 | 8 |
| No model, every name, 4.2 MB | 380 | 378 | 1 | 0 |
| The same plus villages, 6.7 MB | 385 | 378 | 1 | 0 |

385 against 374 is not a clear win (37 only ours, 26 only Nominatim's, p 0.21). On the held half after the fix: Nominatim 349 of 393, Photon 345, and our ceiling is 349. Where we hold the place we miss 5 and they miss 38 or 39, so what's left to win is coverage: they find 18 to 20 of the 25 places we lack.

So the research loop aims at the forward benchmark, and the real searches need more places. One standard error on 384 searches is about 6, so a lead of 2 to 5 is not a win. Judge the final comparison search by search on the same rows (McNemar), with and without the searches nobody could answer from the text.

Memory: 680,000 places at 192 bytes each is about 130 MB, over the 128 MB Workers limit. The extra places therefore go in the table path only. The encoder keeps its vectors for cities500.

The research loop's weights arrive at 16:40, after `forward/both` is built. Its build must take the weights as an argument, so the coordinator can rebuild with one command.

## The 10x target, set 12:30

The owner asked for 10x better. That means a tenth of the baseline's wrong answers, on three tests:

| Test | Baseline wrong | Target | Best so far |
|---|---|---|---|
| Forward benchmark, mean over kinds (bench/score.ts) | 71.9% | 7.2%, so forwardMean 92.8 | 10.9% (forward/table/5mb, dev) |
| Real forward searches our places can answer (tuning half, 379) | 95 | 9 | 9 (trial: forward/table with every name and the extra villages, 10 MB settings) |
| Reverse, by population (bench/reverse.ts) | 20.4% | 2.0%, so headline 98.0 | not scored yet |

"Can answer" leaves out 47 of the 426 tuning searches: 25 name a place that's in neither of our lists, and 22 are a bare name with a bigger namesake ("Athens" meaning the one in Georgia). Nobody can get the second group from the text alone. Against Photon and Nominatim, always quote the full set.

What the tuning misses say:

- With the same training names, the packaged 5 MB encoder (copied 12:35) gets 352 of 426 right with 34 answerable ones wrong. The table without a model got 361 at 12:23. So the encoder should judge the table's candidates, not replace them.
- The benchmark holds out 15% of alternate names, including München, Warschau, Danzig and Nürnberg. A package people install must have them. `bench/queries.ts <dir> release` writes training files with every name. Score those builds only on real searches, never with bench/score.ts.
- Trials at 12:34, with forward/table's code as it stood at 12:28. All right answers out of 426, then answerable ones still wrong out of 379: baseline 290 and 95, every name at 5 MB settings 366 and 14, every name plus villages at 10 MB settings 371 and 9. This is the half we tune on, so it only counts once the held half agrees.
- They fail on different searches. On 200 dev rows per group with no cutoff (12:37): table 90.2, encoder 89.8, at least one right 94.7. A judge that sees only the two confidences gets 92.4 in cross-validation. `forward/both` builds the real one: the table's candidates and evidence go into the encoder's judge.
- Nonsense gets confident answers: "N/A" gives Naha at 1.00, "asdfgh" Las Vegas at 0.98, "asdfgh qwerty" Santiago de Querétaro at 1.00. Real lists are full of blanks and placeholders, so round two must return null or a low confidence for them.
- Still wrong: country names ("Deutschland" gives Partizansk), addresses with only a postcode ("28 rue d'aubervilliers 75018"), "The Woodlands", "7 rue saitn eloi aigremont".

## Research loop, from 12:50

Training time is the limit: on this machine a step takes about 0.5 s once the reader is on, so 28 minutes is about 3,300 steps, and the encoder's validation mean still rose from 66.3 (a1) to 73.3 (a2). `forward/lab` makes training faster, then tries one change at a time on a fixed short budget and logs every run in `forward/lab/results.tsv`, wins and losses alike. The winner gets one long run, a second seed, and an independent check on rows the loop never scored.

GPU timetable: `forward/encoder` and `reverse/encoder` until about 14:00, Ettin from 13:00, `forward/lab` in runs of at most 8 minutes until 15:30, then its long run until 16:30. Ettin gets at most three runs of 15 minutes. Final packages by 17:15.

## Extra places for forward, round two

On the tuning half of the real searches, 36 of 340 city searches name a place GeoNames cities500 doesn't have, so no encoder can pass 89.4% there with that list alone. `forward/places/extra.py` writes `data/extra/places.jsonl`: 442,631 towns and villages that Overture maps and GeoNames lacks, with anything GeoNames knows within 25 km removed, so it holds no benchmark answers. Forward work may read that file, but still not `data/overture` or the raw GeoNames file. The names alone take 1,693 KB, so this is for 5 and 10 MB.

Overture is ODbL, so build these packages with and without the extra places, and report both. Which one ships is the owner's call.

Also answer countries and regions ("Deutschland", "Bavaria"). `Intl.DisplayNames` knows country names in every language for no bytes at all.

## The demo needs this from every reverse package

The demo draws the world by asking the package about every pixel, with no map data of its own. So besides `reverse(lat, lng)`, export from the same object:

- `label(lats, lngs)`: two `Float64Array`s in, `{ town, region, country }` out, each an `Int32Array` of ids with -1 for none. It must agree with `reverse`, and be as fast as possible in bulk: aim for 200,000 points a second or better in one thread.
- `towns`: how many town ids there are. `town(id)` gives `{ name, region, country, lat, lng, population }`, where region is a readable name and country an ISO code.
- `index.js` of every package, both directions, has to import cleanly in a browser. So no static `node:` imports: get `node:fs` inside `open()`, which may be async.
- Points at sea, more than about 10 km from land, get `null` from `reverse` and -1 from `label`. Coastlines will be visible, so train on sea points as well as land. `reverse/labels` finds sea by the absence of any country polygon.

## Ettin, measured 11:15

`data/ettin-17m` (MIT, hash checked): 3.90M network weights, 12.89M vocabulary weights. The 8,000 commonest pieces cover 98.4% of our names and searches. A search is 4-7 pieces at the median. `transformers` is in `/Volumes/Code/CyrusNuevoDia/tweet-lm/.venv` (another project: use it, don't change it).

**Result, 13:50: no.** At equal GPU time (6.2 minutes each, one seed) pretrained Ettin trails our letter encoder by 1.5 to 2.8 points at top 1 on unseen Latin names, typos, messy and hinted searches. It leads by about 4 on other scripts and long searches, mostly on Chinese characters. It is also 1.3 MB larger, 981 KB of that vocabulary. One short seed shows it doesn't clear the bar, not that letters are proven better. Details in `forward/ettin/NOTES.md`.

## Layout

`forward/table`, `forward/encoder`, `forward/ettin`, `reverse/table` and `reverse/encoder` each hold their source, and one folder per size (`1mb`, `2mb`, `5mb`, `10mb`) with a `dist/`. `contenders/` is the earlier round, kept for its code.

## Results

| When | Package | Size | Result |
|---|---|---|---|
| 11:12 | contenders/floor | 1,423 KB | dev: exact 97/99, typos 0, unseen names 0 |
| 11:12 | contenders/fuzzy (no model) | 1,437 KB | dev: typos 89/95, unseen Latin 37/48, unseen other scripts 59/71 |
| 11:12 | contenders/table | 1,717 KB | dev: known names 15-22 uniform, 92-95 weighted, unseen 0-1 |
| 11:20 | Photon, Nominatim | server | held real searches: see the target table |
| 12:03 | contenders/floor | 1,423 KB | reverse dev by population: country 99.5, region 95.0, town 44.3, headline 79.6. By land area, town 49.4 |

## Decisions

- 12:05, reverse truth: the five additions to the town rule in `reverse/labels/NOTES.md` are accepted, and the points are final. The headline doesn't speak for places without mapped town areas (much of Pakistan, India, Vietnam, Iran, Nigeria and Bangladesh). Say so wherever it's quoted.

### The final build (18:08)

- **In `packs/dist`:** the 250 renamed packs, and new files for IN, ID, IR, PK, TH, PH, BD and CN. US, MX and RU stay as they were, because their new versions lose searches they were built for (US 8 and MX 3 in `packs/test`, RU one on its own scorer). The packs from before are in `data/packs/before` on the volume.
- **Router: the 1 MB one.** Without a country, the mean by address over 37 countries is 96.8 with the first router, 97.3 with the 1 MB one and 97.7 with the 2 MB one, on tuning rows. 0.4 points isn't worth doubling what every visitor downloads first, and the rule (half a point) was set before the comparison. The 2 MB one is `data/packs/again/router-2mb.bin`.
- **A country given:** answers under 0.05 are null, not under 0.2. The cut at 0.2 cost 0.3 points by address and 0.8 by town. It answers a few more junk texts (US 20.6 to 23.1% of `bench/blanks.ts`, Japan 5.2 to 7.2%).
- **The package has two functions,** `geocode` and `reverseGeocode` (`packs/join/reverse.ts`, over `reverse/final/5mb` or its successor). `candidates` is only for the scorers now, through `packs/join/index.ts`.
- **A Worker keeps 45 MB of files between searches,** not 70, because `reverseGeocode()` needs about 60 MB beside it. It didn't lower the peak of a mixed worldwide run, which is 159 MB before memory is collected (161 before).
- **Reverse is `reverse/final2/5mb`.** My own check over 5,885 cities of 100,000 or more: 96.7% say their own name at the centre, 89.5% before. The headline of `bench/reverse.ts` is 99.7, 99.8 before.
- **Weights fitted again** with the new router and packs. Tuning addresses, mean over 37 countries by address / by town: 97.3 / 94.2 without a country, 99.2 / 97.5 with it. Traps 41 of 51.
- **Frozen at about 18:14** (`packs/dist/FROZEN`). Nothing in `packs/dist`, `packs/router/dist`, `packs/join/*.ts` or `reverse/final2` changes after this, so the sealed scores are of what ships.

### Repairs after the sealed test (18:24 to 18:33)

The sealed and held scores below are of the build frozen at 18:14. The attack on that build found four faults with simple causes, and they were worth more than an untouched freeze, so the package changed once more.

- **A postcode beside its state** ("2042 NSW", "T2P 1J9 AB") gave the whole state in Australia and Canada. `packs/rules/english/words.ts` now reads it as the postcode: 300 of 300 Canadian codes with their province, and 254 of 300 Australian ones, the same as without the state. "03576 New Hampshire" and "44100 Jal." still give the state.
- **Brazilian postcodes:** the reader takes the nearest known code below, and gave up too early (`packs/engine/index.ts`). 182 of 400 were right before and 360 are now. The other 40 are Manaus.
- **"York" was Yorkshire,** 28 km away, because GeoNames gives the county that other name (`packs/rules/english/index.ts`).
- **A search that is only a state's name** gave a town ("Rio Grande do Sul", "Sachsen", "Wyoming"). `regionFirst` in `packs/join/geocoder.ts` and `stateOf` in `marks.ts` fix it. "Tocantins" and "Hidalgo" still give towns, and "Victoria" alone now means the Australian state and not Hong Kong's district.

No score moved by more than one city. The 3,000 largest cities stay at 98.2%, with Hong Kong's Victoria lost. The 1,393 real searches come out the same against Photon (147 to 54) and Nominatim (324 to 46). Tuning addresses are still 97.3 / 94.2 without a country and 99.2 / 97.5 with it, traps 41 of 51. The held half of `packs/test` is 96.8 without a country and 98.5 with it, as before (USA 90.8 to 91.3 without). Nonsense: 90 of 512 answered, 92 before. Node, workerd and Chromium give one checksum. The replaced packs are in `data/packs/before/frozen`.

| Sealed or held, build of 18:14 | Country given | Not given |
| --- | --- | --- |
| Overture addresses, mean of 37 countries, by address | 98.0 | 96.2 |
| The same, by town | 95.9 | 92.1 |
| `packs/test`, 16,398 searches | 98.5 | 96.8 |

Any later build needs fresh rows for an honest final number: these have now been seen.

## The world test, 24 December, evening

"Let's expand our evalset to be a proper, thoughtful evalset with searches/queries from across the internet-access world", "Do it for all 190 countries". The set, its rules and all results are in [bench/world/README.md](bench/world/README.md).

Two changes came out of its tuning half: a text with commas that is still unsure is asked again without its first parts, and names of countries are read in 71 languages, not 14 (5,466 names typed alone: 4,574 right before, 5,293 after). Addresses in the scoring half, weighted by internet users and with a clear answer, went from 87.0% to 90.7% with the country named and from 87.3% to 89.4% without. Unweighted over all rows: 90.0% to 93.3%, and 87.5% to 90.0%. Web searches didn't move, because they are mostly bare names of places.

Older tests, against the build before: addresses without a country 96.2% to 96.5% (4 lost, 44 gained), names and postcodes 97.09% to 97.04% (15 lost, 7 gained, p 0.13; the cause is in packs/join/NOTES.md). The rest is the same: 3,000 largest cities 98.2%, older real searches 7,374 of 7,979, traps 41 of 51, and Node, workerd and Chromium give one checksum. Tuning addresses are at 97.4 / 94.6 without a country and 99.2 / 97.6 with it.

A 2 MB router and one trained on typed addresses gained too little to ship (packs/router/NOTES.md). **Next: sights.** They are 18% of the places people type into Bing, and 41% come out right. They are also why Nominatim (422 of 500) and Photon (411) beat geocodelm (388) on those searches, though towns are level.

## Sights, 25 December

"Keep iterating /be-ambitious make it epic". The target, set before starting: 422 of the 500 web searches that were asked of the services, level with Nominatim. **Result: 413, from 388.** Photon has 411. The web searches were scored once, at the end. What was built, what it costs and what was tried is in [packs/sights/NOTES.md](packs/sights/NOTES.md), all scores are in [bench/world/README.md](bench/world/README.md).

- Older real searches, held half: 7,374 to 7,487 of 7,979. On the 1,393 asked of the services: 1,294 to 1,302.
- `packs/test`, tuning half: 97.0% to 97.2% without a country, 98.7% to 98.6% with it. Traps 41 to 42 of 51.
- Worse: large cities 98.2% to 98.0%, cities by foreign names and with typos 88.3 to 87.9 (`bench/score.ts dev`), nonsense 91 to 96 of 512 answered, a first search without a country downloads 2.9 MB and not 2.3, and a Worker's peak is 181 MB and not 161.
- Open: the USA, India and Russia have a second file for their sights. That departs from one file a country, and it's one constant to undo.
