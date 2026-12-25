# The router

## A second router, 24 December 18:00

**Ship `data/packs/again/router-2mb.bin`** (1,982,516 bytes after brotli) in place of `dist/router.bin` (979,902). It has the same format and needs no change of code. `geocode()` without a country, with the join's weights fitted again for each router, on tuning searches:

| | First router | Second, 1 MB | Second, 2 MB |
|---|---|---|---|
| Bytes after brotli | 979,902 | 994,871 | 1,982,516 |
| **`packs/judge`, 16,273 searches, right** | 95.62 | 96.23 | **96.58** |
| only this one right / only the first router's | | 180 / 82, p 1e-9 | 225 / 70, p 4e-20 |
| by address / by town, mean over countries | 96.8 / 93.2 | 97.3 / 94.2 | 97.7 / 94.4 |
| **`packs/test`, 16,193 searches, right** | 97.17 | 97.06 | **97.36** |
| only this one right / only the first router's | | 47 / 65, p 0.11 | 91 / 60, p 0.014 |
| `packs/judge/traps.ts` on `geocode()` | 38 of 51 | 41 | 44 |
| Packs opened a search | 1.44 | 1.45 | 1.35 |

The 2 MB file earns its bytes: against the 1 MB one, an earlier 2 MB router of the same shape was right on 118 searches of the judge that the small one got wrong, and wrong on 67 (p 2e-4), and 82 to 42 on `packs/test` (p 4e-4). The 1 MB file doesn't help `packs/test`.

Put it in, from the repo's folder:

```sh
cloud/run cpu=1 memory=2 minutes=3 note=swap -- 'cp packs/router/dist/router.bin data/packs/router/models/first.bin && cp data/packs/again/router-2mb.bin packs/router/dist/router.bin' && cloud/get data/packs/again/weights-2mb.ts && cp data/packs/again/weights-2mb.ts packs/join/weights.ts
```

The weights were fitted with `packs/dist` as it was at 17:55. If packs or `packs/join/weights.ts` or `choose.ts` have changed since, leave out the last two steps and run the line in `packs/join/NOTES.md` instead. `weights-1mb.ts` goes with `router-1mb.bin`, whose own bar has to be 0.5 to refuse at most 1% of real places when it's used without the join. `data/packs/again/join/*/judge-*.txt` list addresses of Overture's, so nothing may be trained on them.

**The router alone:**

| | First | 1 MB | 2 MB |
|---|---|---|---|
| Judge, first / in two / in three | 92.9 / 96.4 / 97.5 | 94.8 / 97.7 / 98.4 | 96.1 / 98.3 / 98.9 |
| Serbia | 52 / 71 / 80 | 61 / 79 / 86 | 68 / 82 / 88 |
| Uruguay | 72 / 83 / 89 | 79 / 88 / 92 | 82 / 88 / 92 |
| French Polynesia | 75 / 76 / 77 | 100 | 100 |
| Luxembourg | 79 / 88 / 91 | **73** / 87 / 92 | 80 / 90 / 94 |
| New Zealand | 81 / 88 / 93 | 81 / 88 / 91 | 84 / 91 / 94 |
| Switzerland | 83 / 92 / 95 | 82 / 93 / 96 | 87 / 97 / 98 |
| Chile | 85 / 94 / 97 | 96 / 99 / 100 | 94 / 99 / 100 |
| Europe, nothing refused | 92.2 / 98.0 / 98.7 | 93.0 / 97.7 / 98.7 | 95.0 / 97.9 / 99.0 |
| USA, the same | 91.7 / 96.5 / 98.0 | 92.7 / 96.8 / 98.5 | 94.2 / 97.3 / 98.1 |
| Bare cities, aliases, typos (`dev`) | 71.7 / 78.1 / 81.6 | 70.8 / 77.5 / 80.9 | 79.8 / 85.6 / 88.2 |
| Non-places answered, at a bar that refuses at most 1% of real places | 29.7% | 32.5% | 28.3% |
| `traps.ts` | 34 of 47 | 44 | 44 |

The 2 MB file is 3,810,195 bytes in memory and opens in 10 to 15 ms, against 6 to 9 (`packs/join` opens it six times). A search still takes 0.2 ms, and Node, workerd and Chromium give the same answers. The 3,000 largest cities typed by name alone stay as they were: 98.2%, against 98.3 (`packs/judge/cities.ts`).

**What isn't solved:**

- **Non-places.** The traps are mostly right now, but I wrote `numbers.ts` after reading them, so they prove little, and on `bench/blanks` nothing moved: 28% still get a country. The made-up numbers taught numbers, and most of those texts are words and names. In `geocode()` 16% of them are answered at the join's limit of 0.2, against 18%.
- **American nicknames and bare ZIP codes** are refused more often: 3 to 4% of the kinds in the American test at the bar of 0.2, against 1.5%. In `geocode()` the USA loses 27 searches and wins 24.
- **Serbia and Luxembourg** stay under 98% without a country: 76 and 92% by address, 57 and 74% by town. Villages there share names with Bosnia, Croatia or Germany. `STREETS` in `build/words.ts` has no Luxembourgish words for streets ("-strooss", "Op der"), which is the next thing to try.
- **SGN, MRS and PTA** still give their airports' cities.
- **I made nine new routers, compared five of them in `geocode()` on the same tuning rows, and took the best**, so expect a little less on held rows. The 2 MB router's first training stage and its 1 MB rival were compared directly, the last one wasn't. No held or sealed row was scored.

**What changed in training:**

- **A bug made most of the first training searches poorer.** `searches.ts` compared a row's number modulo 16 with a shard's number, so shards 16 to 95 saw only the first 400 postcodes of each country and no village without a population. All 96 are right now.
- **`build/numbers.ts`** makes up dates, order and client numbers, phone numbers, sizes and codes as "no place", and postcodes of the right shape for 62 countries that GeoNames has none or few for.
- **An eighth of the postcodes are left out and a fifth of the rest are wrong**, a fifth of the searches are a street or a number and a town with no postcode, and small countries come nearly as often as large ones.
- **Training goes on from the first router's network** (`train.py start=`). For twice as many rows, each row starts as two copies. That takes 2 to 6 minutes on an H100, after 1 to 4 for loading.
- **More names or a wider network** gave the same on the judge: 96 numbers a row with 186 KB of names is better on addresses (96.67) and worse on `packs/test` (97.11), and the 1 MB network with 354,000 names (1,797,773 bytes) helps bare names and Europe but not the judge (94.8).

```sh
for a in 0 16 32 48 64 80; do for i in $(seq $a $((a+15))); do node --max-old-space-size=9500 packs/router/build/searches.ts $i 16 1000000 known-0 again train-again & done; wait; done    # one job for each a, cpu=16 memory=110, 90 s
node --max-old-space-size=6000 packs/router/build/known.ts data/packs/router/models/v15-base.bin 500 least=700                                  # cpu=16 memory=64
bash packs/router/build/again.sh a16x80 500 data/packs/again/try/two.bin data=train-again start=v15x80 bits=16 dim=80 steps=42000               # gpu=H100 cpu=16 memory=160
bash packs/router/build/again.sh c16x80 500 data/packs/again/router-2mb.bin data=train-more,train-again:48 start=a16x80 bits=16 dim=80 steps=30000 lr=0.003
bash packs/router/build/join.sh data/packs/again/router-2mb.bin <tag>; node packs/router/build/paired.ts now2 <tag>                             # cpu=32 memory=190, 4 minutes
```

`train-more` is shards 0 to 47 with the seed "more", after the last changes to `searches.ts` and `numbers.ts`. `train-again` was made before them, with a little less of everything new and more random codes, so running this again gives a slightly different file. `build/compare.ts` makes the second table.

## The first router

One file of 979,902 bytes after brotli says which countries a search may be about. The right country comes first for 92.9% of the judge's real addresses (mean over 37 countries), among the first two for 96.4% and the first three for 97.5%. **Two targets are missed.** 99% at 1.3 packs isn't reached: on our own searches 1.33 packs hold the right one 94.6% of the time. And 27% of text that names no place still gets a country, not 5%.

```ts
import { openRouter } from "./src/index.ts"

const router = openRouter(bytes)                                         // an ArrayBuffer with dist/router.bin
router.route("paris tx")                                                 // { country: string, probability: number }[], best first, 3 at most
router.route("paris tx", 10)                                             // up to 10
router.route("asdfgh")                                                   // []: not a place
router.route("San José", 3, { country: "CR" })                           // [{ country: "CR", probability: 1 }]. Rarely [], even "asdfgh" gets CR
router.route("San José", 3, { near: { lat: 9.9, lng: -84.1 } })
```

- **Open packs in order until the chances add up to a bar, three at most.** 0.8 is a good bar. The curve is below.
- **The chances add up to 1 over all countries**, given that the search names a place. On the tuning half that wasn't fitted on, the first country is given 86.5% on average for the outside searches and is right for 93.2% of them, so it's too modest there. For made-up aliases and typos (`dev`) it says 67.3% and is right for 70.2%.
- **`country`** is returned as it is, whatever the text says, unless the network is over 98% sure that the text is no place. That refuses no real place in the tuning rows, and lets 59 to 68% of non-places through.
- **`near`** raises the countries whose towns lie around the point. Right country first, on 1 in 7 tuning searches: 89.2% without, 97.4% with a point 20 or 150 km from the place, 82.5% with a point somewhere else entirely. So pass it only when it says something about the search. Its weight assumes that one caller in five is elsewhere, which is a guess.

It opens in 6 to 9 ms, and the first search takes 8 to 19 ms more. After that a search takes 0.2 ms, and one of 250 letters 0.5 ms. Node, workerd and Chromium give the same 2,994 answers. The code is 2,698 bytes after brotli, with no dependencies and no `node:` imports. The file is 1,989,368 bytes in memory.

## How it works

- **A small network** hashes the letters, words, digits and signs of a search to 32,768 rows of 80 numbers, of five possible values each. Every row says how much it counts. Their sum goes through one layer of 192 to 253 scores: 252 countries and "no place".
- **Postcodes** of 3 to 5 digits: which countries have this one, from GeoNames' postcode file (78 KB). The network learnt how far to trust them.
- **67,889 names that the network gets wrong by itself**, chosen by people (185 KB). Each raises its countries by what the network lacks to be 98% sure of them when it reads that name alone. Four weights say how much that counts for the whole search, its end and elsewhere.

"Paris" goes to France first and "Paris, Texas" to the USA because of what the network saw in training. No rule was written for either.

`build/searches.ts` makes the training searches out of GeoNames' places, areas and postcodes, in the forms people use: 96 million, 8 to 11% of them text that names no place. Places in `packs/test/rows.ts` are left out of everything but bare names, and the texts of `bench/blanks.ts` are left out, in both halves. Nothing comes from Overture or from the judge's addresses.

## Scores

All on tuning rows. "Other half" is the half of the tuning places that no weight was fitted on. But I compared about ten routers on these same rows and on the judge, so expect a held score to be a little lower. No held or sealed row was scored.

**A network beats names and rules by far.** Right country first, mean over kinds of search, at a bar of 0.5 for "no place":

| Other half | (a) 302,051 names, postcodes, scripts, no network | (b) network and postcodes | (c) with names, shipped |
|---|---|---|---|
| Bytes after brotli | about 1 MB, estimated | 927,933 | 979,902 |
| China | 94.8 | 96.9 | 97.8 |
| Japan | 93.1 | 99.2 | 99.4 |
| Australia | 87.5 | 95.3 | 89.0 |
| Canada | 80.3 | 91.2 | 89.7 |
| Latin America | 83.3 | 94.4 | 96.1 |
| Europe | 82.2 | 87.6 | 92.9 |
| USA | 90.5 | 91.2 | 91.2 |
| Outside, first set | 80.0 | 80.0 | 83.5 |
| Outside, added set | 63.7 | 94.5 | 93.3 |
| dev (aliases, typos) | 49.1 | 71.8 | 70.8 |
| **Judge, first / in two / in three** | 56.3 / 62.5 / 68.0 | 93.2 / 96.9 / 98.1 | 92.9 / 96.4 / 97.5 |

**The shipped file is slightly below (b) on the judge, which PLAN.md says counts most.** (c) has a smaller network (80 numbers a row, not 96) to make room for names. I chose it for names in a neighbour's language, right 78 and 88% of the time on the two halves (67 and 32 searches), and for Europe. A network of (b)'s shape with 22,000 names gets 49 and 41% of those, and 93.2 / 97.0 / 98.1 on the judge. That file is `data/packs/router/models/y15.bin` on the volume, has the same format, and can be swapped in after `build/fit.ts <file> --bar=0.2`. The differences on the judge are within chance. (a) wasn't given a "no place" answer, which only helps it.

**Against the finished packages**, right country first on all tuning rows, mean over kinds (`build/packages.ts`, and 100 less `abroad` and `silent` of the judge):

| | forward/table, 5 MB | forward/both, 10 MB | Router, bar 0.5 |
|---|---|---|---|
| China | 61.5 | 73.5 | 97.8 |
| Japan | 52.7 | 75.1 | 98.4 |
| Australia | 56.7 | 71.1 | 92.4 |
| Canada | 79.3 | 83.7 | 89.2 |
| Latin America | 89.1 | 86.8 | 96.5 |
| Europe | 75.3 | 83.5 | 92.1 |
| USA | 81.0 | 86.3 | 91.4 |
| Outside, first set | 90.5 | **94.3** | 84.8 |
| Outside, added set | 87.8 | 92.5 | 92.7 |
| dev | 93.1 | **97.1** | 71.5 |
| Judge | 78.1 | 83.4 | 92.9 |

**The big package still names the country better for a bare city, alias or typo.** It holds the names, and 1 MB can't. Many `dev` aliases are GeoNames' machine transliterations, which I left out of the names on purpose.

**Packs opened against how often the right one is among them**, other half, at the shipped bar of 0.2, which counts refused places as misses:

| Open until | Regional | Outside | All real rows, dev included |
|---|---|---|---|
| the first only | 1.00: 93.6 | 1.00: 88.1 | 1.00: 90.1 |
| 0.7 | 1.14: 95.8 | 1.28: 92.0 | 1.24: 93.3 |
| 0.8 | 1.21: 96.8 | 1.40: 94.4 | 1.33: 94.6 |
| 0.9 | 1.31: 97.0 | 1.56: 96.3 | 1.47: 95.3 |
| 0.99 | 1.72: 97.4 | 2.19: 96.8 | 1.94: 95.7 |

**Judge by country**, first / in two / in three (the sample by address, not the one by town. 300 addresses each, so about 3 points either way):

| | | | |
|---|---|---|---|
| AT 96.3 / 99.6 / 99.6 | AU 97.3 / 99.0 / 99.7 | BE 95.3 / 99.0 / 99.7 | BR 97.3 / 99.6 / 99.9 |
| CA 96.7 / 99.7 / 99.7 | **CH 83.3 / 92.3 / 95.0** | **CL 84.7 / 94.4 / 96.7** | CO 99.7 / 100 / 100 |
| CZ 99.3 / 100 / 100 | DE 100 / 100 / 100 | DK 90.3 / 97.0 / 97.3 | EE 100 / 100 / 100 |
| ES 90.0 / 96.7 / 98.4 | FI 95.0 / 97.7 / 99.0 | FO 94.7 / 99.7 / 99.7 | FR 95.7 / 97.7 / 98.4 |
| GL 99.0 / 99.3 / 99.6 | HK 99.3 / 99.6 / 99.9 | HR 95.3 / 98.3 / 99.3 | IS 98.3 / 100 / 100 |
| IT 99.7 / 100 / 100 | JP 99.7 / 100 / 100 | LI 97.0 / 100 / 100 | **LU 79.0 / 87.7 / 91.0** |
| MX 99.7 / 100 / 100 | NL 99.7 / 100 / 100 | NO 97.0 / 98.7 / 99.4 | **NZ 80.7 / 88.4 / 93.1** |
| **PF 75.0 / 76.0 / 77.0** | PL 99.7 / 99.7 / 100 | PT 100 / 100 / 100 | **RS 52.0 / 70.7 / 80.4** |
| SI 99.0 / 100 / 100 | SK 92.7 / 96.4 / 97.4 | TW 90.7 / 99.0 / 100 | US 95.7 / 99.0 / 99.3 |
| **UY 71.7 / 82.7 / 89.4** | | | |

**By where the answer comes from** (bar 0.5, every search once, first / in three): Overture outlines 98.5 / 99.8 (2,662 searches), written by hand 83.5 to 91.4 / 89.9 to 97.3 (1,007), outside searches 90.0 / 97.5 (7,933). `build/score.ts --countries --sources` has all of it.

## What it gets wrong

- **Text that is no place.** At the shipped bar of 0.2, 27 to 28% of non-places are answered and 0.8 to 1.0% of real places refused. At 0.01 it's 12 to 16%, and 5 to 6% refused. The ones that pass look like places: "Abraham Lincoln", "Innenstadt", "Giovanni Rossi", "weltweit". I wrote the list of everyday words in `build/words.ts` after reading which tuning non-places passed. Words that `bench/blanks.ts` asks were taken out of training, but the numbers may still flatter it. So whoever joins router and packs must let a pack say no. All but 3% of the invented names in `dev` get a country too.
- **The coordinator's note of 16:36 in PLAN.md came too late for this build**, because I read it at 16:58. `packs/judge/traps.ts` gives 34 of 47 right. Wrong are 20241105, 241105, "Password 90210", "Client 75008", "P51 1944", "T34 1942", "1024 MB", "order 100243 shipped", "SKU 94043", SGN, MRS, PTA and "Athens 10557" (USA 0.71, Greece not in three). The fix is to train again with dates, order numbers and codes beside ordinary words as "no place", and with towns of countries whose postcodes GeoNames lacks.
- **Namesakes and foreign names, looked at by hand on the shipped file:** "Paris" France 0.95, "Paris, Texas" USA 0.70 and France 0.26, "paris tx" USA 0.97, "London, ON" Canada 0.80, "Danzig" Poland 0.94. But "Florenz" gives Italy only 0.25, and "San José" Mexico before Costa Rica.
- **What the bar of 0.2 costs.** Real places that look blank are refused 8.2 and 2.4% of the time on the two halves, and a ZIP code with its state 20 and 9%. A pack can turn down a non-place that got through, but can't bring back a place that was refused. Whoever prefers that raises the bar: it's the f32 at byte 48 of the file, and 0.5 refuses 0.1 to 0.3% and answers 33 to 37% of non-places.
- **Belgium**, on the 101 tuning rows outside the judge: 47.5 first, 75.2 in two, 80.2 in three, at a bar of 0.5. I haven't looked into why.
- **Addresses that name no country, region or known town.** Serbian streets look Croatian or Bosnian, Uruguay's look Argentinian, New Zealand's look British or American. In French Polynesia nearly every address is "1671, Pirae", whose number looks like a postcode of Norway or Belgium.
- **Bare postcodes.** "75018" exists in several countries. A bare ZIP code goes to the USA first 27 to 31% of the time.
- **Small places with a state** in Canada (82%) and Australia, and First Nations communities (63 to 75%, on 28 searches).
- **Bare names shared by big places.** "London" comes back as Britain, but with less certainty than it should have.

## Two other routers, 24 December

Both were tested inside the whole geocoder on the tuning half of the world test (5,260 addresses with a clear answer, no country given) and on the older tuning addresses. Neither ships.

| Router | Size, brotli | World test | Older addresses, 16,273 |
| --- | --- | --- | --- |
| The one that ships | 1.0 MB | 91.5% | 96.5% |
| Twice the size, `data/packs/again/router-2mb.bin` | 2.0 MB | 91.6% | 96.8% |
| The same, trained on typed addresses too, `data/world/router-typed.bin` | 2.0 MB | 91.8% | 96.9% |

The typed addresses (`build/typed.ts`) helped only in towns the router may have seen: 89.1% against 88.7%. In towns no training saw it was 90.8% against 90.9%. The older test of names and postcodes doesn't favour it either, 97.26% against 97.33%.

## Building it again

Everything runs through `cloud/run`, and big files go to `data/packs/router`.

```sh
bash packs/router/build/prepare.sh
node --max-old-space-size=33000 packs/router/build/names.ts                                 # memory=36
node --max-old-space-size=9000 packs/router/build/rows.ts; node packs/router/build/codes.ts
for i in $(seq 0 95); do node --max-old-space-size=9500 packs/router/build/searches.ts $i 16 1000000 known-0; done      # 16 at a time, cpu=16 memory=110
python packs/router/build/train.py out=v15x80 data=train-known-0 bits=15 dim=80 levels=2 span=2.0 hidden=192 steps=50000   # gpu=H100 memory=160, 7 minutes
python packs/router/build/model.py v15x80 known-0 base
node --max-old-space-size=6000 packs/router/build/known.ts data/packs/router/models/base.bin 186            # cpu=16 memory=64
python packs/router/build/model.py v15x80 known-186 router
node packs/router/build/fit.ts data/packs/router/models/router.bin --bar=0.2 --kinds
bash packs/router/build/judge.sh data/packs/router/models/router.bin
bash packs/router/build/runtimes.sh data/packs/router/models/router.bin
```

These steps were run one by one with other file names, never in one go as written here. The result won't be byte for byte the same: shards 0 to 47 were made when `searches.ts` still wrote 8% non-places, 48 to 95 with today's 11%, and training on a GPU isn't repeatable.

What didn't help: telling the network about the stored names as it trains (judge 91.4 to 92.1, against 91.3 to 91.7 without, and names in a neighbour's language fell to 41% until they also raised their countries directly). What helped most was more training searches: 16 to 48 million and postcodes took a network of (b)'s shape from 90.9 to 93.3 on the judge, and 96 million added nothing more there.
