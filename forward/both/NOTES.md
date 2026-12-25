# Table and encoder together

**The packages to ship are in `forward/final`**, which builds on this folder with the lab's final weights at 5 and 10 MB. The tables below describe the packages of 16:24, in `forward/both/<size>`.

The combined package beats the plain table at every size, and the plain encoder at the two sizes that has (89.3 at 5 MB, 91.0 at 10). Scored on 24 December with the scripts in `bench/`, on dev and on the tuning halves:

| | 1mb | 2mb | 5mb | 10mb |
|---|---|---|---|---|
| Weights | tiny64 | small2L | mid5L | mid5L |
| Size, KB | 997 | 1,996 | 4,998 | 6,504 |
| **forwardMean** (`score.ts`) | **73.7** | **91.0** | **94.3** | **94.9** |
| 95% range | 72.7 to 74.6 | 90.3 to 91.6 | 93.8 to 94.8 | 94.4 to 95.3 |
| Plain table | 70.3 | 82.0 | 88.9 | 88.9 |
| Unseen Latin names, evenly / by population | 39.2 / 70.0 | 68.0 / 79.4 | 72.0 / 79.6 | 74.0 / 79.6 |
| Unseen names in other scripts | 63.6 / 87.8 | 87.2 / 94.0 | 91.6 / 93.0 | 91.8 / 94.2 |
| Typos | 58.2 / 95.2 | 93.6 / 96.8 | 93.6 / 97.6 | 94.0 / 98.0 |
| Real searches, first set (`outside.ts`, 441) | 81.9% | 85.3% | 86.2% | 86.2% |
| Plain table on those | 83.0% | 85.3% | 85.7% | |
| Real searches, all 7,933 | 62.3% | 71.3% | 73.2% | 73.1% |
| Non-places answered, first set (`blanks.ts`, 232) | 2.6% | 2.2% | 1.7% | 1.3% |
| Real places found, first set (103) | 90.3% | 97.1% | 98.1% | 98.1% |
| Non-places answered, added set (295) | 23.7% | 21.0% | 21.4% | 20.0% |
| Real places found, added set (168) | 91.1% | 95.8% | 96.4% | 94.6% |
| Startup, median and 95th percentile query, ms | 501, 3.7, 5.2 | 605, 6.7, 10 | 661, 6.6, 14 | 622, 7.1, 15 |

At 1 MB, the plain table is a little better on the first set of real searches, 366 against 361 of 441, which is within chance. It has 24,000 more places. But it answers 30% of the non-places in the first set, and at any size finds only 80 to 85% of its real places. So the combined package is the one to ship there too. Before this work (the build of 13:52, 7,493 KB) the 10 MB package had 93.1, answered 24.6% of non-places and found 97.1% of real ones.

Release packages from the same weights lie at `<size>/release/dist`. On the first set of real searches they find 361, 377, 382 and 381 of 441, and their numbers on non-places are within a point of those above.

## Making a package

```sh
forward/both/release.sh <weights.pt> <1mb|2mb|5mb|10mb> [benchmark|release] [option=value...]
cloud/get forward/both/5mb/dist
```

Everything runs on Modal, straight from the repo and the volume. The first job (`known.sh`, H100, about a minute, skipped for weights it has seen) exports the weights and records how sure they are of each of the 901,745 names in `data/release`. The second (`chain.sh`, 48 cores) builds the package twice, runs 44 processes of searches through both, fits the judge, bundles, and scores. A run takes 4 to 6 minutes. One took 10, because Modal started the second job over.

- **benchmark** stores the names in `data/train`, goes to `<size>/dist`, and is scored with all three benchmarks.
- **release** stores the names in `data/release` as well and goes to `<size>/release/dist`. Held-out names are in there, so it's only scored with `outside.ts` and `blanks.ts`. Its judge is the one fitted on benchmark names.
- The options are those at the top of `build.ts`. They override the size's own split.
- If the weights leave no room for the rest, the build stops and says how many KB were left.

`chain.sh` with `FAST=1` stops after the judge's own report, which computes the same cells as `bench/score.ts`. `DEV=large` does it on ten times as many searches, and that's what the trials below use, because `dev` alone can't tell apart builds within half a point.

## How it answers a search

1. `src/clean.ts` undoes what copying from a web page does: tags, `Z&uuml;rich`, `KÃ¶ln`.
2. Four parts put places forward: the table (exact and misspelt names, with regions, countries and street words explained), the encoder's vector search, the memory (a hash of each other name's sound), and any run of words that spells a place's name.
3. The encoder reads up to 20 of those closely.
4. The judge, a small network, gets 48 numbers about each candidate and picks one or none. Candidates within 25 km of each other add up.
5. If the judge isn't sure, `src/elsewhere.ts` asks other sources.
6. An address with a French or Italian postcode and no town it knows falls back to the main town of the postcode's area.

## How the bytes are spent

The table stores the names that the encoder gets wrong first, weighted by population and divided by length. `train/doubt.py` measures that per name, in nats.

Trials on `dev-large`, by the judge's report. It gives the same numbers as `bench/score.ts` within a tenth or two, on more searches. "Plain table" is `forward/table` at that size, by `score.ts`.

| Size | Weights | The rest | forwardMean |
|---|---|---|---|
| 1 MB | tiny64, 152 KB | 155,000 places, 5,000 other names | **74.3** |
| | tiny64L | the same | 73.9 |
| | tiny64 | 146,000 places, 17,000 names | 73.8 |
| | tiny64 | 135,000 places, 30,000 names | 72.9 |
| | tiny64 | 120,000 places, 48,000 names | 66.1 |
| | tiny96, 265 KB | 120,000 places, 16,000 names | 65.0 |
| | small2, 433 KB | 90,000 places, 7,000 names | 68.3 |
| | plain table | 180,400 places | 70.3 |
| 2 MB | small2L, 434 KB | all 237,941 places, 82,000 names | **91.1** |
| | tiny96 | all places, 114,000 names | 90.2 |
| | small2 | all places, 74,000 names | 90.0 |
| | small2 | all places, 28,000 names and 70,000 in the memory | 89.7 |
| | small2 | 200,000 places, 138,000 names | 85.9 |
| | plain table | all places | 82.0 |
| 5 MB | mid5L, 1,121 KB | 616,000 names | **94.8** |
| | LR1, 2,058 KB, from the lab | 392,000 names | 94.3 |
| | mid5 | 614,000 names | 94.2 |
| | small2 | all 627,000 names, 4.5 MB in all | 94.1 |
| | plain table | | 88.9 |
| 10 MB | mid5L | all names and the whole memory, 6.5 MB in all | **95.2** |
| | LR1 | the same, 7.4 MB | 94.8 |
| | mid5 | the same, 6.5 MB | 94.7 |
| | small2 | the same, 5.8 MB | 94.7 |
| | plain table | | 88.9 |

tiny64, tiny96, small2 and mid5 are mine, trained for 22 minutes. small2L and mid5L had 45 minutes and the lab's newer recipe (`drop=0`, more pairs and invented names), tiny64L the same recipe for 20 minutes. They're otherwise the same as those without the L. LR1 is a lab run of 45 minutes at a3's size. How a net is trained matters more here than how large it is: mid5L beats LR1 at half the bytes. At 1 MB the newer recipe made no difference: tiny64 also gets 73.9 on the final code. Its 74.3 and the other splits at 1 MB were measured on code from earlier in the day. tiny96 trained again for 20 minutes with the newer recipe came out the same in its own validation (84.0 against 83.7), so it wasn't built. All of mine are made by `train/small.sh` and lie in `work/weights` on the volume.

What that says:

- **Below 2 MB, places come first.** A place that isn't in the list can't be found by any of its names, so the 1 MB package has the smallest net and almost no other names. It still beats the plain table, because the net reads typos and foreign spellings without having them stored.
- **From 2 MB on, stored names and weights are worth about the same per byte.** At 5 MB, LR1 costs 220,000 more stored names than mid5 and comes out even.
- **The memory only pays when there's room left over.** A name costs it less than it costs the table, but it says less, too.
- **Coordinates and populations** are cut to 11 bits and whole doublings at 1 and 2 MB. At 2 MB that saves 225 KB over the larger sizes. 12 bits instead of 11 made no measurable difference.
- **At 10 MB, 3.5 MB are left over.** Names have run out, so only a larger net or more places can use them.

## The judge has to learn on names nothing has seen

If the judge learned on names the encoder was trained on, or that the package stores, it would trust both too much. So:

- 5% of the names in `data/train` are validation names, picked by a hash of the folded name (`heldOut` in `forward/encoder/places.ts`). The lab's training leaves them out, their romanised and respelt forms too.
- The judge learns on a second build (`fit` in `build.ts`) whose table and memory leave them out as well. Its searches for unseen names are drawn only from those. Its searches for known names are drawn from the ones that are stored, as in the benchmark.
- Every tenth search is kept out of the fit, and the first block of `work/<tag>/report.txt` scores those.
- Weights trained with `final=1` have seen the validation names. `known.sh` marks them, and `chain.sh` then refuses to fit a judge. Pass `judge=` with the judge of a benchmark build of the same size, whose weights had the same shape and training but not those names. Each benchmark build leaves its own at `forward/both/<size>/dist/judge.json` on the volume:

  ```sh
  forward/both/release.sh <final weights.pt> 5mb release judge=forward/both/5mb/dist/judge.json
  ```

  The next benchmark build at that size replaces that file, so make the benchmark package first and the release after it, not side by side.
- Nothing from `dev`, `real` or `blanks` goes into the fit. The tuning halves were used to choose between builds, and their misses were read. The word lists in `src/everyday.ts` and `train/lists.ts` and the sentences in `train/collect.ts` were written from general knowledge, but after seeing the names of the kinds in `bench/blanks.ts`, and for the sentences, some tuning rows. So the scores on the added set of blanks are a little flattering. Only the held half can say how much, and it hasn't been scored.

## Simple searches

`train/simple.ts` makes 9,000 searches from public lists and `data/train`: countries in 35 languages, regions, and towns with words around them.

| | first build of today | now, 5mb | now, 1mb |
|---|---|---|---|
| Country alone, any of 35 languages | 89.5% | 95.0% | 95.4% |
| Region and country, "Haryana, India" | 58.9% | 98.8% | 93.4% |
| "City of X, ST", "Town of X, ST" | 99.3% | 99.0 to 99.3% | 99.0% |
| Other words around a town | 96 to 99% | 96 to 99% | 96 to 99% |

The first column is a build with mid5 at 10 MB, before any of the rules below.

- **A country on its own means its largest city**, unless a larger town has that name: "Peru" is Lima, "Granada" is the one in Spain. `bench/outside.ts` counts "Deutschland" as Berlin as wrong, because its answer is within 150 km of the middle of Germany. That row can't be won without returning such points instead of towns, which nobody has decided on.
- **A region with its country means the region's largest town.** The table used to do that only for a region alone (`adapt.ts` adds it).
- **A postcode with a street but no town** is answered with the main town of its first two digits, which is within 25 km for about one in three. Doing better takes a list of postcodes.
- **Everyday words** are marked by `src/everyday.ts`, 11 KB of phrases in about 35 languages. The judge gets the share of a search that they cover, inside and outside the name it found. They count as places only if they're the main name of a town of 10,000 people.

## Adding another source of places

`src/elsewhere.ts` is the one place for it. A source takes a folded name and returns a position and how sure it is. Its places have no number in our list, so they can't go through the encoder or the judge. They're asked only when the search has no everyday word in it and the judge's confidence is below `DOUBT`, and count for `TRUST` times what they say. The source is asked about the whole search, or about what's before the first comma if the rest only names its country or region.

The villages of `forward/places` are plugged in already. `villages=<file>` puts a store into the package, and builds without one leave its reader out of the bundle:

```sh
forward/both/release.sh <weights.pt> 10mb benchmark villages=../../data/villages/benchmark-2000.bin
```

Use `benchmark-*` files in benchmark builds and `release-*` in release builds.

The measurements are in `forward/final/NOTES.md`. In short: villages used to make non-places look like places, because among millions of names there's one for most words. Since 16:36 they're only asked when the judge is almost sure that nothing it knows fits (`DOUBT` 0.1) and the search has no everyday word in it. That keeps nearly all of the real searches they win, and non-places no longer rise. The figures for villages in earlier reports (3.9% of non-places answered with 4 MB) are from before that rule.

## Faults

- **At 2 MB, the better net is worse on real searches.** small2L beats tiny96 by a point on dev, but finds 376 of the first 441 real searches against 381, and 71.3% of all 7,933 against 72.2%. It leaves room for 32,000 fewer names. The first difference is within chance, and dev decided.
- **Real searches barely gain from size.** The tuning half of `bench/outside.ts` is within a few points from 2 MB to 10 MB. Most misses are villages that aren't in the list, and towns in the US with a larger namesake.
- **Text that looks like a name still gets an answer**: people named like places (Savannah Guthrie), things named after them (Stockholm syndrome), and common words in languages with few phrases in `src/everyday.ts`. On the added set of blanks, about one non-place in four is answered.
- **Memory in a Worker**, whose limit is 128 MB (`bench/runtime/measure.ts`): 50 MB at 1 MB, 78 at 2, 103 at 5 and 110 at 10, all with the nets above. The larger LR1 takes 121 at 10 MB, so a larger net still may not fit, nor may villages beside it. Opening takes 0.5 to 0.75 s. The first search takes 60 to 75 ms, because the list of everyday words is made then.
- **"Franca" is France and not the town in Brazil**, because the country rule compares folded names. Country names in Bulgarian, Croatian and Norwegian often aren't known at all, since the table's list doesn't have those languages.
