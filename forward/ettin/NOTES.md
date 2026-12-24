# Does a pretrained text encoder help? (Ettin 17M in the 5 MB forward geocoder)

2026-12-24. No, not in this package. The bar was a clear win over the from-scratch letter encoder at the same size and training time. Ettin is 1.3 MB larger, and after equal GPU minutes it is behind on four of six kinds of search, by 1.5 to 2.8 points at top 1. It leads on other scripts and on long searches by 4.2 to 4.3 points, and most of the first lead is Chinese characters. So no 5 MB package was built.

That rests on one seed and 6.2 minutes of training each. It shows that Ettin doesn't clear the bar, not that the letter encoder is proven better.

## What is compared

Every arm trains the same dual encoder. The places, training rows, loss, batch size and trigram place encoder are `forward/encoder`'s, copied at 11:35 into `base/` so nothing moves while we measure. Only the query encoder changes.

- **ettin**: `jhu-clsp/ettin-encoder-17m`, pretrained, 7 layers, width 256, on 8,000 of its 50,368 pieces. 5.95M weights.
- **random**: the same network and vocabulary with random weights. CPU only.
- **letters**: `forward/encoder`'s own letter-level encoder. 3.25M weights.

Validation uses the rows and weights of `contenders/neural` for unseen Latin names, other scripts and typos (checked equal), plus the messy, hinted and long searches `forward/encoder` added. A hit is a place within 25 km. "Weighted" draws rows by population as the benchmark does, "even" counts every row once. No reader or re-ranker is involved. The text itself is `forward/encoder`'s, which keeps commas, so it differs from `contenders/neural`'s on 86 of 19,418 Latin rows and 948 of 14,603 in other scripts. The training rows differ too (messy, hinted and long searches were added), so these numbers don't sit beside `m1.log`.

## Pretrained Ettin against letters, equal GPU minutes

One GPU run, 13:20 to 13:34, 6.2 minutes of training for each encoder, weights rounded to about 3.8 bits for the last 30%. One seed.

| Top 1 / top 32 | latin | other scripts | typos | messy | hinted | long |
|---|---|---|---|---|---|---|
| Ettin, weighted (1,971 steps) | 59.9 / 85.1 | **71.4 / 92.3** | 75.7 / 99.0 | 84.8 / 99.3 | 91.1 / 99.7 | **89.6 / 99.3** |
| Letters, weighted (1,635 steps) | **62.3 / 87.4** | 67.1 / 88.6 | **78.5 / 99.6** | **86.3 / 99.3** | **93.9 / 99.8** | 85.4 / 98.7 |
| Ettin, even | 49.9 / 78.9 | **64.7 / 91.4** | 79.6 / 98.9 | same | same | same |
| Letters, even | **52.6 / 80.7** | 60.0 / 86.8 | **81.9 / 99.6** | same | same | same |

For scale, `forward/encoder`'s a1 is the same letter encoder after 26 minutes, some of it spent on its reader: weighted 63.7 / 88.9, 73.3 / 92.7, 78.4 / 99.5 and 87.2 / 99.6 for the first four columns.

By script, every row counting once (`work/compare.log`, up to 6,000 rows of each kind):

| Top 1 / top 32 | rows | Ettin | letters | letters after 26 min (a1) |
|---|---|---|---|---|
| Latin, 1-2 pieces | 552 | 26.6 / 63.2 | 33.3 / 69.4 | 30.6 / 69.6 |
| Latin, 3-4 pieces | 2,903 | 45.3 / 77.2 | 49.3 / 79.1 | 52.0 / 80.5 |
| Latin, 5-6 pieces | 1,711 | 58.3 / 83.2 | 60.3 / 83.7 | 64.2 / 85.2 |
| Latin, 7 or more | 834 | 62.9 / 86.2 | 64.6 / 86.8 | 70.0 / 88.7 |
| Cyrillic | 2,166 | 73.2 / 94.8 | 74.2 / 94.7 | 76.5 / 95.7 |
| Arabic | 1,301 | 69.1 / 96.4 | 68.1 / 95.8 | 72.9 / 95.9 |
| Chinese characters | 1,054 | 42.7 / 78.8 | 19.1 / 55.7 | 38.4 / 76.6 |
| Katakana | 281 | 62.6 / 93.6 | 53.7 / 90.0 | 65.1 / 93.6 |
| Hangul | 164 | 41.5 / 82.9 | 57.3 / 93.3 | 62.8 / 93.9 |
| Devanagari | 151 | 77.5 / 98.0 | 73.5 / 98.7 | 74.8 / 98.7 |
| Armenian | 132 | 60.6 / 77.3 | 59.1 / 78.0 | 62.1 / 82.6 |
| Hebrew | 111 | 59.5 / 93.7 | 47.7 / 92.8 | 58.6 / 92.8 |
| Greek | 106 | 66.0 / 88.7 | 66.0 / 87.7 | 69.8 / 90.6 |

Ettin is furthest behind on Latin names it reads in one or two pieces, the ones it could have met before. My reading is that the place encoder works from spelling, and a whole-word piece hides the spelling. That wasn't tested on its own.

## What pretraining is worth to Ettin (CPU, 11:42 to 13:00)

One thread each, batches of 256, 66 minutes on the clock, no rounding, a smaller window of negatives. They saw 0.5M searches against 2M in the GPU run, so this shows a head start and not where the two would end.

| Top 1 / top 32, weighted | latin | other scripts | typos | messy |
|---|---|---|---|---|
| pretrained, 1,937 steps | 36.2 / 77.6 | 45.8 / 84.1 | 57.4 / 96.7 | 70.2 / 97.5 |
| random, 1,799 steps | 25.4 / 71.1 | 26.3 / 68.7 | 49.7 / 93.4 | 61.4 / 93.6 |

Half way, at 1,100 and 1,024 steps, the same columns read 21.1 / 65.7, 27.2 / 73.0, 41.9 / 91.1 and 55.3 / 93.9 for pretrained, and 14.5 / 56.0, 12.7 / 51.6, 32.9 / 82.4 and 42.8 / 85.8 for random.

The two also differ in steps (7%) and in the network's learning rate. Pretrained weights did best at Muon 0.005 and Adam 5e-4: the from-scratch rates (0.02, 2e-3) were behind at step 500 (loss 1.77 against 1.59) and gentler ones (0.002, 2e-4) at step 250 (3.98 against 3.58), so both were stopped. Random weights only ran at the from-scratch rates.

`cpu-gentle.pt` can't be scored again: the byte pieces were renumbered at 11:47, after it had started.

## Size

One byte per weight in steps of `coarse` × RMS, then brotli, as `bench/score.ts` counts it.

| At coarse 0.3, about 3.8 bits | Ettin | letters |
|---|---|---|
| Vocabulary | 962 KB | in the letters table |
| Tokenizer merges | 19 KB | none |
| Query network with its output layers | 1,874 KB | 1,556 KB |
| Letters table and place encoder | 158 KB | 158 KB |
| Total | 3,013 KB | 1,714 KB |

With 1.4 MB of names and coordinates, Ettin leaves about 0.6 MB for a reader, the code and any stored names. Letters leaves 1.9 MB.

The same Ettin checkpoint, which learned with coarse 0.3, read at other steps (top 1 / top 32, weighted):

| coarse | total | latin | other scripts | typos | messy |
|---|---|---|---|---|---|
| none | | 58.4 / 86.0 | 70.2 / 91.3 | 74.1 / 99.0 | 83.6 / 99.2 |
| 0.3, 3.8 bits | 3,013 KB | 59.9 / 85.1 | 71.4 / 92.3 | 75.6 / 99.0 | 84.8 / 99.3 |
| 0.5, 3.1 bits | 2,458 KB | 46.9 / 79.1 | 58.8 / 87.1 | 59.9 / 95.4 | 74.7 / 98.0 |
| 0.7, 2.6 bits | 2,077 KB | 39.7 / 75.0 | 47.6 / 81.9 | 47.2 / 90.6 | 64.1 / 95.9 |

What 4 bits cost wasn't isolated: "none" is this same checkpoint without rounding, not a network trained without it. Coarser steps lose 10 to 28 points at top 1 when training hasn't seen them. At coarse 1.0 (2.1 to 2.2 bits a weight) Ettin comes to 1,728 KB, about what letters takes at 0.3. That wasn't trained or scored.

The pretrained weights before any training, vocabulary and network only: 2,792 KB at 0.3, 2,493 at 0.4, 2,268 at 0.5, 1,916 at 0.7 and 1,578 at 1.0.

## Vocabulary

8,000 pieces, closed under the merges that build them, cover 98.88% of the pieces our training searches use. A removed piece falls apart into smaller kept pieces, at worst into bytes, so nothing is unknown. Names are shown to Ettin as " Mount Pleasant" (leading space, capitals), because that is how it met them. A search is then 4.5 pieces on average for Latin names, 8.6 for other scripts, 4.3 for typos and 6.3 for messy ones. On the older training rows the average for Latin names was 4.49 with all 15,919 pieces in use, 4.53 with 8,000 and 4.75 with 4,000. What the cut costs in accuracy wasn't measured.

## Speed

One search, tokenizer included, in one thread of WASM SIMD with float weights, best of 15 on a busy M3 Max:

| p50 / p95 | latin | other scripts | typos | messy |
|---|---|---|---|---|
| Ettin | 4.5 / 7.1 ms | 6.7 / 14.5 ms | 5.3 / 8.3 ms | 5.8 / 9.2 ms |
| Letters | 3.9 / 8.0 ms | 3.6 / 8.6 ms | 4.7 / 8.9 ms | 6.7 / 13.6 ms |

A training step took 0.19 s with Ettin and 0.23 s with letters. All timings here were taken while other builds kept the machine at a load average of 20 to 80.

As a cross-encoder Ettin took 114 ms at p50 over 8 candidates (146 pieces) and 236 ms over 16, on a heavily loaded machine (a scratch measurement, with no script kept), and the limit is about 50 ms for the whole query. It would also need a second 1.8 MB network. So that step was dropped without training one.

## Checks

- `net.py` matches transformers' ModernBERT within 4.2e-5 on values up to 73.
- The browser tokenizer agrees with the tokenizers library on all 242,659 validation searches. Korean has to be put back together (NFC) first.
- The WASM encoder matches PyTorch within 9.2e-5 on values up to 74.

## GPU time

- About 12:03: one smoke test, 53 seconds, both encoders (mean 192 ms a step with Ettin, 248 with letters).
- 13:20 to 13:34: one of the three allowed runs, `./gpu.sh duel`. A place held in the queue for a second run was given up before it started.

## Commands

```sh
cd forward/ettin
PY=../../contenders/neural/.venv/bin/python

uv run --offline --no-project --python 3.12 --with tokenizers --with numpy python vocabulary.py 8000
PYTHONDONTWRITEBYTECODE=1 /Volumes/Code/CyrusNuevoDia/tweet-lm/.venv/bin/python check.py    # against transformers
./compile.sh && $PY parity.py && node parity.ts                                             # browser code against PyTorch
./gpu.sh duel                                                                               # the GPU run
$PY fit.py score ettin@0 ettin ettin@0.5 ettin@0.7                                          # rounding, on the CPU
$PY compare.py ettin letters letters-a1                                                     # by script
$PY size.py ettin 0.3 0.5 0.7 1.0 && $PY size.py letters 0.3 0.5
node speed.ts ../encoder/5mb

# CPU probes; the pretrained ones add body_lr and body_muon as above
OMP_NUM_THREADS=1 $PY fit.py out=cpu-random encoder=random device=cpu batch=256 window=20480 steps=2200 minutes=66 warm=100 checks=2 body_lr=2e-3 body_muon=0.02
```

`base/` and `work/letters-a1.pt` are copies of `forward/encoder` (11:35) and its `work/a1.pt`.

## Not done

- No GPU run with random weights, no second seed, and nothing longer than 6.2 minutes. Whether Ettin keeps its lead on Chinese characters after 28 minutes is open (`./gpu.sh ettin-long`, `./gpu.sh letters-long`).
- No letter encoder grown to Ettin's size.
- No run without rounding, and none trained at coarser steps.
- No cross-encoder and no 5 MB package. Neither `bench/score.ts` nor `bench/outside.ts` was run.

## Next

Spend the 1.3 MB on stored names or a larger letter encoder. The one thing worth taking from Ettin is Chinese characters: they carry no spelling, so the letter encoder has to memorise them one by one, and more training rows or a larger share of them might close that gap for far fewer bytes. a1 reached 38.4 after 26 minutes where this run had 19.1 after 6, so longer training alone probably does most of it.
