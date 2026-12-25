# forward/encoder

Text in, place out, from a letter-level encoder trained from scratch on `data/train`. `5mb/dist` is the finished package. `10mb/dist` is the same model with a fuller memory, 5.8 MB in all.

## How it works

1. **Two encoders, one search.** `src/engine.c` turns the query into a 192-number vector (8 blocks of convolution and attention over letters, 3.25M weights). Every place has a vector too: a gated sum of its name's letter trigrams, its region's name and its country. Nothing is stored per place, all 238k vectors are computed at startup, and a query scans them in about 3 ms.
2. **A reader.** The best candidates go through a small transformer (1M weights) that compares their letters with the query's, and that can say "none of these". It decides between near-identical names, and it uses population.
3. **A sound memory** (`src/memory.ts`, 1.5 MB). The weights can't hold 640k other names. Each one is stored as a 14-bit hash of how it sounds, with the place it belongs to and a 7-bit check of its exact spelling. An unseen name often sounds like a known one (53% in Latin letters, 64% in other scripts), so the memory also proposes places for names it doesn't hold.
4. **Spelling evidence** (`src/evidence.ts`). For each candidate: which words of the query its name explains, how many typing slips that takes, how likely that is by chance, and whether the rest names its region or country.
5. **A judge** (`src/judge.ts`, 24 hidden units) weighs all of that. It's fitted on searches the model never trained on. Its margin over "not a place" is the confidence.

The sound and script rules in `src/sound` come from `contenders/fuzzy`. The model and the training searches are new.

## Scores

`dev` is `bench/score.ts <folder> dev`, "outside" is the tuning half of `bench/outside.ts`, and "messy" is `data/bench/messy.jsonl` within 25 km (`train/messy.ts`). Pairs are every place counted once / weighted by population.

| | fuzzy (no model) | model alone | + spelling rules | **5mb** (+ memory) | 10mb (fuller memory) |
|---|---|---|---|---|---|
| KB | 1,437 | 3,477 | 3,479 | **4,972** | 5,787 |
| dev mean | 72.8 | 64.3 | 82.9 | **89.3** | 91.0 |
| exact name | 99.8 / 100 | 37.6 / 67.0 | 99.8 / 99.8 | 96.6 / 98.8 | 98.8 / 99.8 |
| with region or country | 99.4 / 100 | 81.8 / 94.2 | 99.0 / 100 | 99.4 / 100 | 99.4 / 100 |
| other name, trained, Latin | 40.4 / 51.2 | 42.8 / 83.0 | 49.4 / 83.6 | 86.8 / 95.4 | 96.4 / 99.2 |
| other name, trained, other scripts | 59.0 / 72.0 | 52.0 / 91.0 | 71.8 / 95.2 | 95.8 / 99.6 | 99.0 / 100 |
| other name, never seen, Latin | 36.8 / 47.6 | 40.4 / 65.6 | 47.0 / 68.4 | 53.6 / 73.0 | 54.4 / 73.0 |
| other name, never seen, other scripts | 58.8 / 71.0 | 49.8 / 79.4 | 74.4 / 87.2 | 77.8 / 88.2 | 79.2 / 89.0 |
| typo | 89.0 / 94.6 | 45.2 / 71.0 | 89.8 / 95.6 | 89.4 / 96.2 | 90.6 / 95.6 |
| messy | 79.0 | 89.0 | 96.9 | 96.5 | 96.7 |
| outside: street search | 0 of 68 | 59 of 68 | 63 of 68 | 64 of 68 | 64 of 68 |
| outside: city | 84.5 | 74.8 | 84.8 | 81.9 | 84.5 |
| outside: city, German name | 38.7 | 48.4 | 48.4 | 67.7 | 80.6 |
| outside: typed by hand | 78.8 | 84.8 | 87.9 | 87.9 | 87.9 |

Another judge fitted for a 6-bit check scored 89.2 on dev and 84.5 on outside cities, so the last memory bit gained nothing certain there. With it, outside cities fall to 81.9, below fuzzy's 84.5. Dev typos are level with fuzzy when every place counts once. The clear gains are other names, messy text and street searches.

Speed of `5mb` on this shared machine, best of several: startup 221 ms, a query 11 ms at the median and 18 at the 95th percentile. Under heavy load the same package took 16-22 ms and up to 1 s to start. After opening it holds 84 MB of WASM memory and about 33 MB of other buffers. It runs in workerd, where `engine.wasm` must be passed to `create` as a module.

**Known faults**

- Keyboard mashing gets a confident answer: "xqzvbnt" gives Cuxhaven at 0.94. Every invented name it trained on looks like a name, and on those the confidence behaves (4% of dev's fakes get over 0.5, so 0.5 is a fair cut-off). Add mashed keys and everyday words to the fakes in `prep.ts` and to `collect.ts`.
- The memory costs a little on exact names (99.8 down to 96.6, places counted once), because a hash sometimes matches another place by chance. More bits help, as `10mb` shows.
- Memory use is close to the 128 MB limit: about 117 MB once open, but about 132 MB just after `open()`, before garbage collection. workerd ran it, but doesn't enforce the limit locally.
- The "+ spelling rules" judge was fitted on candidates that the memory had helped to find, so that column may be slightly off.

## Rebuild

From this folder. `.venv` is a link to `../../contenders/neural/.venv`.

```sh
node --max-old-space-size=24000 train/prep.ts            # data/train -> work/*.bin, 1-3 minutes
train/gpu.sh a1 minutes=26 pairs=160 fakes=56 rerank_from=0.12 coarse=0.3 coarse_from=0.7
train/gpu.sh a2 start=a1 minutes=28 lr=1e-3 muon=0.01 pairs=256 fakes=96 rerank_from=0 coarse=0.3 coarse_from=0.3
train/gpu.sh a3 start=a2 minutes=28 lr=1e-3 muon=0.01 pairs=256 fakes=128 rerank_from=0 coarse=0.35 coarse_from=0
.venv/bin/python train/export.py a3                      # -> work/a3.weights
sh compile.sh                                            # -> src/engine.wasm

# The judge is fitted on a package whose memory leaves the validation names out.
echo '{"up":[],"bias":[],"down":[],"skip":[1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],"none":0}' > work/judge0.json
node build.ts work/a3.weights work/c5fit work/judge0.json sound=14 check=7 named=20000 fit
node train/collect.ts work/c5fit 0.4                     # three processes, 3-10 minutes
.venv/bin/python train/judge.py work/c5.judge.json

node build.ts work/a3.weights 5mb work/c5.judge.json sound=14 check=7 named=20000
node ../../bench/score.ts 5mb dev; node ../../bench/outside.ts 5mb; node train/messy.ts 5mb
```

- `10mb` took the same steps with `sound=18 check=10 named=0` for both builds and its own judge, `work/b10.judge.json`. Every memory setting needs its own judge. `10mb/dist` was built just before `build.ts` stored populations more coarsely, so refit its judge when rebuilding.
- `prep.ts` changed between a1/a2 and a3: a3 also saw local names in street searches ("via Roma, Milano"), errands in nine other scripts, country names in the searcher's language, and typos of other names. A fresh a1 would see them from the start. Validation changed with it, so the numbers in `a2.log` and `a3.log` can't be compared. The judge's reports can.
- `work/vocabulary.json` fixes the letters' order. Delete it only to train from scratch.
- `train/parity.py <name>` and `node train/parity.ts <folder>` compare the WASM engine with PyTorch. Run both after touching `engine.c` or `export.py`.
- `judge.py <out> without=memory` and `without=rules` show what those parts are worth.
- Build options are separate arguments. `"sound=14 check=6"` in one string builds a package without a memory.

## Other sizes

A weight costs 0.45-0.5 bytes after brotli (`coarse=0.3` to `0.35`). Code is 25 KB and the judge 2 KB. All 238k places take 1,388 KB: names 995, coordinates 236, populations 121, regions 30. Expect three GPU runs of under 30 minutes for each size, as above. The network's shape is set on the first command, and later runs must repeat it.

`train/plan.py` makes untrained weights of a shape, to check it in a package first. It predicted the trained 5 MB weights to within 1%. Measured that way:

| target | shape | weights | what's left |
|---|---|---|---|
| 1 MB | `d=96 wide=192 char=32 trigram=96 D=96 pair=64 pair_wide=128 pair_blocks=2 blocks=cacaca coarse=0.5` | 0.64M, 259 KB | 715 KB for places. All of them take 1,388 KB, so some must go |
| 2 MB | `d=128 wide=256 char=32 trigram=128 D=128 pair=96 pair_wide=192 pair_blocks=2 blocks=cacaca coarse=0.5` | 1.06M, 426 KB | 130 KB for a memory: few hash bits, large places only |
| 10 MB | `d=384 wide=1024 blocks=cacacacaca pair=224 pair_wide=448 coarse=0.35` | 13.2M, 5,920 KB | 2,278 KB for the full memory (`sound=18 check=10 named=0`), 9.6 MB in all |

- **1 MB:** filter `loadTrain()` in `places.ts` by population, then run `prep.ts` and everything after it. 150k places have at least 1,000 people and 70k have at least 5,000. The names' size sets the threshold, and `forward/table/1mb` fits 704 KB of them. Nothing else in the pipeline needs to change.
- **2 MB:** keeps all places. Cutting to 500 people and up (199k places) would pay for a real memory, which is worth more here than weights are: at 5 MB, one more memory bit (95 KB) raised my own validation by 0.8 points (dev by 0.1).
- **10 MB:** this shape is about twice as slow as the 5 MB one on the same busy machine (encoding a query took 19 ms against 4.5, reading candidates 45 against 27), so check the 50 ms limit on a quiet one. It also takes 101 MB of WASM memory before any buffers, so it will pass 128 MB unless something shrinks, such as `D`. Give it five or six GPU runs, and more letters in the reader's names (`READ_MAX`) if time allows.

The trained packages at these sizes don't exist yet, except for the 5.8 MB one.

## What didn't work

- **The model alone.** It wins on other names of large places and loses on plain exact names, because its "not a place" score doesn't separate a strange real name from an invented one. Spelling evidence does.
- **Feeding the raw search score into the reader.** It's around 1,000 by the end of training, and the first a1 run diverged. The reader now sees how far each candidate is behind the best.
- **Scoring the shortlist from the one-byte vectors.** With a softmax scale of 1,500, rounding noise changed the order. The search now takes 160 and rescores them at full precision.
- **Float matrix products.** Whole-number SIMD halved the time per query.
- **JavaScript loops at startup, and long WASM calls.** Engines swap in fast code only between calls. Moving the loops into WASM and calling it in pieces halved startup.
- **A float table of trigram vectors.** It pushed memory past 128 MB while starting. The table is 16-bit now.
- **Re-encoding the names.** Lower case with exceptions saved 1%, and decomposed accents 0.8%. Not worth the code.
- **Coordinates as bit lengths plus raw bits:** 2% smaller than varints under brotli. Not adopted.

## Next

1. Train the 10 MB shape above, on the current data from the start.
2. Fit the judge on more searches (`collect.ts <folder> 1`) and on both halves. It has only seen 5,000.
3. Compress the names harder. 995 KB of the 5 MB is names under brotli, and every 95 KB buys a bit of memory.
4. Names never seen before in Latin letters are the weakest cell, and 14% of the right places never reach the reader. More places per sound, or a second search over the memory's names, would raise that ceiling.
5. Teach it that keyboard mashing isn't a place (see Known faults).
6. Two places with one name are settled by population. A country hint from the caller would fix most of what `bench/outside.ts` still counts as wrong ("Columbia", "Athens", "Peoria" in the US).
