# Forward packages without a neural network

**For the engineer of `forward/both`, 24 December, 15:35, from "runtime".** Your 15:27 build was measured in workerd on a free machine: it opens in 0.80 s (0.88 at worst), holds 121 MB of the 128 a Worker may use, and its first query takes 73 ms.

- `src/forms.ts`, `geocoder.ts`, `words.ts`, `channel.ts` and `sounds.ts` changed at 14:55. Lists now go into the kernel in pieces, so names and aliases are no longer kept there a second time. In your 15:27 build the kernel takes 15.0 MB, against 33.4 in the 13:52 one, and 13,441 queries get the same answers in all four sizes. All your edits in `adapt.ts` still match.
- `Pool` now holds plain arrays (`codes`, `starts`, `places`, `tolls`) and no kernel addresses, and `readPool` no longer takes the kernel.
- `build.ts` now calls plain `clang` and `wasm-ld`, so it runs in the cloud. Rebuilding 1mb there gave the same files, apart from kernel.wasm, and the same answers.
- 121 MB leaves little room. A Worker can never let go of the files it imports, so aliases.txt alone costs 7.4 MB.

**For the engineer of `forward/encoder`:** it holds 123 MB at 5 MB and 126 at 10. 84 MB of that is WebAssembly memory, mostly place vectors at a byte a number. `forward/both/src/nibbles.c` keeps them at four bits, which by the comment in `forward/both/adapt.ts` takes 23 MB instead of 46.

Every spelling of every place is kept as plain letters, and a query is matched against all of them. Nothing here is a neural network. The one learned part is a table of what it costs to write one chunk of letters for another (18,995 rules), counted from the training aliases.

## Scores

`node forward/table/score.ts`, on the final builds. MEAN averages the three. "Outside" is the tuning half of the forward searches in bench/outside.ts (441), "messy" is all 5,000 rows of data/bench/messy.jsonl, right within 25 km.

| size | KB | MEAN | dev | outside | messy |
| --- | --- | --- | --- | --- | --- |
| 1mb | 999 | 80.9 | 70.3 | 83.0 | 89.3 |
| 2mb | 1,994 | 87.9 | 82.0 | 85.3 | 96.4 |
| 5mb | 3,939 | 90.3 | 88.9 | 85.7 | 96.4 |
| 10mb | 4,003 | 90.3 | 88.9 | 85.7 | 96.4 |
| contenders/fuzzy | 1,437 | 74.0 | 72.8 | 70.2 | 79.0 |
| contenders/table | 1,717 | 54.0 | 44.5 | 70.0 | 47.6 |

The two contenders were scored earlier in the day, when bench/outside.ts had 426 forward searches in this half.

10mb is 5mb with finer coordinates. All the training data fits in 3.9 MB, so more bytes don't help this design.

These scores are on data I tuned on: weights, the split of bytes and the street words were chosen looking at dev, the tuning half of outside, and messy. Expect the held-out scores to be a little lower.

## How a query is answered

1. Words are romanised (script tables, pinyin) and each run of up to six is looked up among names and aliases.
2. Each candidate costs, in nats: how surprising the place is (90% by population, 10% evenly), how far the spelling is off, and the least cost of explaining the other words as regions, countries, street words, numbers or junk. Region and country words only help places inside them. "Rue" favours countries that have rues.
3. If words are left unexplained, two scans run over everything: a weighted edit distance for typos (names and aliases, 16 at a time in WebAssembly SIMD), and the learned chunk costs for foreign and unseen spellings (names only).
4. A logistic formula turns the cost, the margin over the best answer elsewhere and how name-like the words are into a confidence. It is fitted on training data (lab/confidence.py).

## Where the bytes go (KB, brotli)

| | 1mb | 2mb | 5mb | 10mb |
| --- | --- | --- | --- | --- |
| names | 700 | 995 | 995 | 995 |
| coordinates, populations, regions | 173 | 266 | 420 | 485 |
| aliases | 72 (20,000) | 651 (173,000) | 2,442 (626,672) | 2,442 |
| sound rules, Chinese and Japanese readings | 34 | 62 | 62 | 62 |
| WebAssembly and JavaScript | 20 | 20 | 20 | 20 |

1mb keeps 180,400 of 237,941 places, chosen by population per byte of name, with populations below 65,536 to the nearest power of two and cells of about 20 km by 10 km at the equator.

## Audit of contenders/fuzzy

No stored dev answers, and known and unseen aliases score alike. But its dev/ scripts printed dev queries next to their answers and counted dev's typos, so its hand-written sound rules, generic words and script-to-country table can't be shown to be clean. I dropped them. The learned rules replace them. The letter tables for scripts, the letter model and the first version of the scan come from fuzzy.

## Rebuild

```sh
node forward/table/build.ts 1mb   # also 2mb, 5mb, 10mb
node forward/table/score.ts       # three scores for every size, or name folders
```

`QUICK=1` skips compression and minifying and lets lab/ scripts change weights. Build with it before using lab/fast.ts, evaluate.ts, tune.ts, cost.ts or dump.ts, and without it at the end.

- `node lab/samples.ts` then `QUICK=1 node build.ts hold`: a tuning set from data/train alone, and a build without the aliases it asks about.
- `node lab/tune.ts hold 5 1300 1`: random search over the weights.
- `node lab/dump.ts hold 1`, then lab/confidence.py with the venv in contenders/neural: refits the confidence.
- `node lab/em.ts out.json K=1 MA=2`: retrains the chunk costs (7 minutes on a busy machine). The shipped lab/r-K1-A2.json came from contenders/table/lab/em2.ts, which this is a copy of. A retrained file isn't identical: it had 23,639 rules, and 15,661 of the shipped 18,995 were among them. I haven't scored it.
- `node lab/speed.ts 5mb`, `node lab/latency.ts 5mb`: startup and query times.

## Speed

In workerd on a free server core: 0.29 s to open at 1mb, 0.39 at 2mb, 0.43 at 5mb and 0.30 at 10mb (that one on a faster machine). The median query takes 0.2 to 0.4 ms and the 95th percentile 5 to 13. It holds 30, 43, 56 and 56 MB. `bench/runtime/README.md` has the full table, with Chromium.

## Tried and dropped

- A context-mixing coder for names: 914 KB instead of 994, but 5 seconds to unpack (lab/dropped).
- Lowercase names with capitals by rule: 2 KB saved. Dropping accents: 27 KB, but worse names in the answers.
- Learned search over aliases as well as names: about +0.1 MEAN on a sample of dev, for longer queries.
- More aliases and fewer places at 1 MB: flat between 18,000 and 45,000 aliases, worse at 80,000. Favouring short names more strongly: up on dev, down on messy.
- No aliases at 1 MB: 78.9 against 80.4 with 18,000.
- Refitting the confidence with final weights: no better, so the first fit stayed.

## Known problems

- About 20 of the 49 misses among real "city" searches at 5 MB are names shared by several cities where the searcher meant the American one (St. Petersburg, Santa Clara, San Mateo). Population alone picks another.
- Unseen Latin aliases are the weakest cell (55 uniform, 66 weighted at 5 MB). Many of the misses look nothing like the name on record.
- Postcodes are ignored, so "30125 sestiere san polo" isn't Venice.
- Confidence is too low for a city found inside a street address: 0.3 for "55 rue de lille paris".

## Next

1. A small prior for where searches come from (the caller's country, or English meaning the US and UK).
2. Leading postcode digits for France, Italy, Germany and Spain, in street queries only.
3. Score the retrained rules, and rules learned with longer chunks.
4. A faster names coder with two or three contexts: each 5 KB saved at 1 MB is another 1,000 places.
