# Training the forward encoder

Everything here runs on Modal through `cloud/run`. The model is the one in `forward/encoder`, with the same keys and the same `.pt` format, so `train/export.py` and `build.ts` there take these weights unchanged.

## Retrain it

    ./go.sh <run> B200 72 "python -u train.py out=<run> seed=0 minutes=57 steps=300000 <settings>"
    ./go.sh finish H100 8 "python finish.py <run> <final name>"
    CPU=8 MEMORY=32 ./go.sh pack - 30 "./package.sh <run>"

The final settings, apart from shapes: `rerank_from=0.04 roman=0.12 made=0.2 made_from=made2 match=4 pairs=768 fakes=256 coarse_from=0.65 average=0.999 drop=0 alike=4`. `5mb` itself (F1) had no `alike`. `10mb` had `drop=0.05`. `2mb` and `1mb` took steps of `lr=1.4e-3 muon=0.014`, and `1mb` was also taught by M0. `work/<run>.json` holds the exact settings of every run.

| File | What it does |
|---|---|
| `go.sh`, `wave.sh` | Start one run, or every line of settings with every seed |
| `show.sh`, `groups.sh` | Scores from the logs, or `results.tsv` averaged over seeds |
| `record.sh` | Adds finished runs to `results.tsv` |
| `finish.py` | Picks the last or the averaged weights on half A, scores that on half B, puts the files in `data/weights` |
| `package.sh` | Builds the encoder's own package around a run in `/tmp`, holds the engine to PyTorch, refits the judge, scores dev |
| `extra.ts` | Romanised names of the training aliases |
| `invent.py`, `gather.py`, `names.ts` | The language model that writes other names for places, its output as training rows, and as `data/weights/names.tsv` |
| `speed.py`, `profile_cuda.py`, `errors.py` | Milliseconds and dollars a step, time by operation, what goes wrong on unseen names |

## How runs are judged

`read` is the share of validation searches where the reader's first choice is right, averaged over kinds of search. `found` is the share with the right place among its 32 candidates. `kept` adds a cutoff that lets 5% of invented names through and moves more between seeds, so choices were made on `read`. Pairs are by population / evenly. Validation has two halves: A chose between runs, and B was scored once for each set in `data/weights` and chose nothing. `5mb` was also ahead of `5mb-alike` on dev before it got its name. No row of either was trained on.

"No guess" counts only searches that the written names in `names.tsv` (three times or more) and the romanised ones don't already answer. A package may store those names as well, and this avoids counting the same gain twice.

## Nvidia

With dropout off in float32, the CPU and an A10G print the same losses to 1e-5 for 14 steps from `a3`. bfloat16 drifts from them by up to 0.005.

| | A10G | L40S | A100 | H100 | B200 |
|---|---|---|---|---|---|
| ms a step, 320 pairs | 136.0 | 65.1 | 76.8 | 49.8 | |
| dollars for 10,000 of them | 0.52 | 0.43 | 0.29 | 0.65 | |
| ms a step, 768 pairs | | | | 61.8 | 50.8 |
| dollars for 10,000 | | | | 0.80 | 1.11 |
| ms a step, 768 pairs, 10 MB shape | | | | 71.2 | 59.4 |

The A100 is cheapest, the B200 fastest. One line was a quarter of the GPU's time: the backward pass of `gate[edge]`, a lookup of six numbers by every pair of letters. As a product with one-hot rows it took H100 steps from 66.4 to 61.8 ms and B200 steps from 61.8 to 50.8.

## What helped

12,000 steps from scratch, three seeds each, means on half A with the lowest and highest seed in brackets. Each line adds to the one above unless it says otherwise.

| | read | unseen Latin | unseen, other scripts |
|---|---|---|---|
| As it was | 81.35 (80.40-82.89) | 70.7/59.2 | 83.9/75.1 |
| Romanised names as 12% of the batch | 81.94 (80.57-83.06) | 73.8/61.0 | 84.6/75.4 |
| No dropout | 83.45 (82.83-84.01) | 76.3/63.6 | 85.2/77.0 |
| The reader starts out looking at equal letters (`match=4`) | 85.21 (85.09-85.30) | 77.2/65.9 | 86.5/79.4 |
| The reader sees 768 pairs a step, up from 320 | 87.73 (87.67-87.82) | 79.4/68.4 | 87.5/81.8 |
| Names the language model wrote twice or more, 20% | 87.65 (87.53-87.88) | 80.1/69.2 | 88.8/83.4 |
| Steps 0.6 as large | 88.04 (87.90-88.19) | 80.6/69.4 | 88.5/83.7 |
| Instead of smaller steps and written names: 1,024 pairs, 384 invented names, 16 candidates | 88.39 (88.24-88.49) | 79.9/70.0 | 88.0/82.9 |
| Instead of smaller steps and written names: taught by three finished runs | 88.21 (87.92-88.37) | 80.2/69.2 | 89.0/83.2 |

The reader was the bottleneck. Its loss sits still, then falls within a few hundred steps, and how soon that happens is mostly luck: seeds of the first line differ by 2.5 points. Starting it on equal letters and giving it more pairs makes every seed fall early, and the spread shrinks to 0.15.

**Longer training alone is worth more than any one of these.** With nothing changed, 36,000 steps score 88.12 and 88.79 where 12,000 score 81.35 on average, a gain of 7.1. The same 36,000 steps with romanised and written names, 768 pairs and `match=4` score 90.24 and 89.73, only 1.5 more on average. On unseen Latin names they matter more: 82.1/71.8 against 77.0/67.6 from longer training alone.

No use, or too close to call: spelling changes made by rule in 10% of names (82.23), slips in 15% of the aliases (82.58), 32 candidates for the reader (83.26 against 81.94, but with nearly three times the candidates to read), four reader blocks (85.30 against 85.21), a wider and coarser net of the same size (81.82 against 81.94, and again 86.24 against 87.73), all written names by count (86.74 at 20%, 86.57 at 35%), steps half as large again (85.66).

Three times as much weight on the reader's loss also hurt (87.22 against 87.65).

## Final weights

Shapes and scores on both halves are in `data/weights/README.md`. Half A, `read`:

| | seeds | steps | read | unseen Latin | unseen, other scripts |
|---|---|---|---|---|---|
| `a3` and 900 steps, where the day began | 2 | | 78.22 (77.90-78.54) | 64.4/57.5 | 77.2/72.2 |
| 5 MB shape, 36,000 steps, nothing changed | 2 | 36,000 | 88.46 (88.12-88.79) | 77.0/67.6 | 89.3/83.8 |
| with romanised and all written names, 768 pairs, `match=4` (M0, M1) | 2 | 36,000 | 89.98 (89.73-90.24) | 82.1/71.8 | 91.3/85.9 |
| the same with names written twice or more, 57 minutes on a B200 (F0-F2) | 3 | 61,000-73,000 | 91.61 (91.31-91.90) | 82.9/74.6 | 92.4/88.3 |
| 10 MB shape, the same (B1) | 1 | 52,000 | 92.16 | 83.8/75.6 | 92.5/88.6 |

Going on from M0 for half an hour gave 90.81 taught by M0 and M1, and 91.36 with 1,024 pairs. A fresh run of twice the length beat both.

Four candidates "spelled alike" (`alike=4`) cost nothing measurable and stop the reader from falling for places another list offers it. Without them it drops 7 points when 8 such places join its candidates. Being taught by a run that never saw them undoes it: Z7k and Z3k had `alike=4` and still fell by 6.1 and 5.3.

Inside the encoder's package, each with its own judge (`package.sh`, `bench/score.ts dev`), evenly / by population:

| Weights | Memory | Places | KB | dev | unseen Latin | unseen, other scripts | typos |
|---|---|---|---|---|---|---|---|
| a3 | 14, 7, 20000 | all | 4,972 | 89.6 | 53.6/72.8 | 77.8/89.4 | 89.4/96.0 |
| L0, longer training alone | 14, 7, 20000 | all | 4,973 | 92.4 | 63.2/75.4 | 87.8/93.8 | 91.8/96.8 |
| M0 | 14, 7, 20000 | all | 4,979 | 93.9 | 71.8/82.0 | 90.0/95.6 | 91.2/96.4 |
| `5mb` (F1) | 14, 7, 20000 | all | 4,973 | 94.5 | 75.2/82.0 | 90.8/95.0 | 92.8/96.8 |
| `5mb-alike` (F0) | 14, 7, 20000 | all | 4,977 | 94.3 | 73.2/80.8 | 90.2/95.8 | 92.2/98.0 |
| `10mb` (B1) | 14, 7, 20000 | all | 7,733 | 94.3 | 75.2/82.2 | 89.4/95.2 | 92.6/97.0 |
| `5mb` | 18, 10, 0 | all | 5,757 | 94.8 | 74.6/81.4 | 90.8/95.4 | 93.0/97.0 |
| `10mb` | 18, 10, 0 | all | 8,517 | 94.8 | 75.2/81.8 | 91.0/94.6 | 93.8/97.2 |
| `2mb` (Z7a) | none | all | 2,124 | 90.2 | 66.4/79.4 | 86.8/94.2 | 90.8/96.4 |
| `2mb` | none | 500 people and up | 1,935 | 85.3 | 61.2/81.0 | 82.8/94.0 | 78.8/96.4 |
| `1mb` (Z3k) | none | all | 1,795 | 88.3 | 62.4/76.0 | 83.8/92.6 | 91.2/96.6 |
| `1mb` | none | 3,000 people and up | 1,004 | 68.7 | 40.6/77.4 | 59.2/92.8 | 40.8/93.4 |
| no network, `forward/table/2mb` | | | 1,994 | 82.0 | 36.0/63.8 | 64.6/86.6 | 86.6/93.2 |
| no network, `forward/table/1mb` | | | 999 | 70.3 | 21.8/58.4 | 51.6/83.2 | 62.0/93.0 |

The range `bench/score.ts` gives for one package's dev score is about 0.5 either way, so everything from 93.9 up is close to level, and the 10 MB weights buy nothing there for 2.8 MB more. Memory is written as `sound, check, named`.

**At 1 MB the network is a draw with the plain table.** It loses 1.6 points on the mean, because 380 KB of weights leave no room for places under 3,000 people. By population alone it wins every kind but plain and hinted names, and it finds twice as many unseen Latin names evenly.

## Not done

- A final run on validation too (`final=1`) for a release build.
- Seeds for the 10, 2 and 1 MB shapes: each rests on one long run.
- A long run with 1,024 pairs from scratch. That was the best of the short ones.
- A teacher trained with `alike`, and a teacher for a long 5 MB run.
- A 1 MB network under 250 KB, which would make room for more places.

## Earlier: the step on the Mac's GPU, 13:00 to 13:50

Measured before training moved to Nvidia, against `before/`, the copy of `forward/encoder/train` this folder started from. The checks were `race.py`, `profile_step.py`, `same_losses.py` and `same_gradients.py`.

### Result

Milliseconds per real step, old and new in turns of 16 steps on the same batches from `a2.pt`, default settings (320 pairs, 96 invented names), 13:43 to 13:46, load average about 70:

| | Before | Now | |
|---|---|---|---|
| Reader on | 520.8 (478-550) | 337.4 (303-385) | 1.54 times faster |
| Reader off | 237.7 (229-250) | 172.3 (165-194) | 1.38 times faster |

In brackets, the fastest and slowest of five turns.

### Where the time went

The old step from `a2.pt`, 256 pairs and 96 invented names, waiting for the GPU after each part (13:07, process at nice 5, 66 steps). Milliseconds, mean over the length mix of medians per query length:

| Part | Total | of which CPU, issuing calls |
|---|---|---|
| Optimisers | 180 | 179 |
| Reader, forward and backward | 257 | 153 |
| Query encoder, forward and backward | 125 | 71 |
| Scoring all places | 29 | 6 |
| Place encoder, trigrams and their backward, dual loss | 35 | 13 |
| Clipping | 7 | 6 |
| Sampling and copying | 3 | 3 |
| All | 675 | 472 |

So the CPU was the limit, not the GPU: 70% of this step was spent issuing calls, on a busy machine and at low priority. At normal priority one call later cost 0.01 to 0.07 ms. The old Muon and AdamW made about 2,460 calls between them, counted on the CPU with a tiny batch and including the first step's buffer creation. Encoding every place for the bank takes 0.1 to 0.3 s once per 200 steps, about 1 ms a step, so it isn't worth touching.

### What changed

- `flat.py` keeps all weights in one tensor. The cast to float16 is one call, clipping six, AdamW one fused call per group, and Muon works on slices of it. The query encoder and reader run in float16 throughout, where autocast kept turning the running sums back into float32.
- Muon's iteration does two large products instead of three.
- Dropout draws all its masks at once, and the width-5 convolution is one `conv1d` instead of five slices, scaled and summed (6.6 against 8.3 ms, forward and backward).
- The reader sorts pairs by name length and reads them in three groups with fixed limits. Half of all names are at most 9 letters, and all were padded to 20.
- The place encoder uses `embedding_bag` (3.0 against 10.1 ms), and the log-sum over all places comes from the softmax already computed.

### Is learning unharmed?

- In float32 on the CPU, with dropout off, old and new code print the same losses to 5 decimals for 13 steps from scratch, through the reader switching on, and within 1e-5 for 15 steps from `a2.pt`. Once rounding (`coarse=0.35`) is on they drift by up to 0.02, since a weight near a rounding boundary can fall either way. An earlier version of the new code also gave the same validation lines (80 rows a kind) and the same saved weights (to 4e-6).
- In float16 on the GPU, one step's gradients have these cosines to float32. Old: letters 0.99945, query 0.99960, places 0.99990, reader 0.99952. New: 0.99913, 0.99930, 0.99986, 0.99900. So the new code rounds a little more.
- 300 steps from scratch, seed 0, reader on from step 75, one run each:

| | mean | dual@1 | top 32 | read | kept | evenly: top 32 | read | kept |
|---|---|---|---|---|---|---|---|---|
| Before | 21.29 | 40.5 | 70.4 | 41.2 | 29.0 | 70.4 | 26.7 | 13.5 |
| Now | 20.36 | 40.4 | 70.1 | 41.0 | 27.7 | 70.4 | 26.7 | 13.1 |

The search and the reader's choice are level, within 0.3. The headline mean is 0.9 lower. It averages only the two `kept` columns, which hang on one cutoff set by the invented names. Nobody has measured how much that moves between seeds, so **"within noise" is not proven for the mean**. Run both sides with `seed=1` before trusting differences of a point.

### Tried, no use

- Scaling the loss by 1,024 so small float16 gradients survive: cosines moved in the fourth decimal.
- `torch.compile` on the query encoder: 245 against 260 ms at 32 letters, after a 14 s compile for each length.
- Metal's own `scaled_dot_product_attention` in the reader: 148 against 127 ms written out, at 16 letters with three groups. In the query encoder they tie at 16 letters and it's 220 against 206 at 32, so writing that one out too may be worth a few ms.
- Reader groups sized by asking the GPU for lengths: that version, with the wait for the answer and over three times the reader's calls, gained nothing: the race at 13:12 was 542 before and 560 now.

### Not tried

- How often the reader's length limits cut a name short. They come from the lengths of the right answers, not of the wrong candidates.
- Fewer places (`window=20480`). One product over 102,400 places took 27 ms and over 61,440 took 9.
- A shorter shortlist, fewer Muon iterations, a second seed, and equal minutes instead of equal steps.
- Scores in float16 have steps of 1 at today's softmax scale of 1,600, so the log-sum over places is off by up to about half a unit. Both versions share this.
