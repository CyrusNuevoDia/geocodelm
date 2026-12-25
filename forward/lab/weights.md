# Forward encoder weights

Made by `forward/lab`. Each set has three files: `<name>.pt` (state and config, as `forward/encoder/train/export.py` reads it), `<name>.weights` (coded for the engine) and `<name>.json` (every score on both halves). A file only gets its final name once it's complete.

Scores are the model alone, without rules, memory or judge, on validation searches it never trained on. Half A chose between runs. Half B was scored once for each set and chose nothing. Pairs are by population / evenly. "No guess" leaves out the searches that `names.tsv` already answers.

| Name | Shape | KB coded | Run, seed, steps | Half | read | latin | other | typo | latin, no guess | other, no guess |
|---|---|---|---|---|---|---|---|---|---|---|
| `5mb` | d=256, wide=512, cacacaca, pair=160, pair_wide=320 (as before) | 2,064 | F1, 1, 73,500 | A | 91.96 | 83.1/75.5 | 92.3/89.2 | 95.8/92.5 | 70.0/61.2 | 89.8/84.9 |
| | | | | B | 92.04 | 82.5/77.2 | 92.1/88.6 | 95.8/92.2 | 68.9/62.8 | 89.5/83.5 |
| `5mb-alike` | the same | 2,067 | F0, 0, 62,400 | A | 91.61 | 83.0/74.6 | 92.1/88.3 | 95.4/92.7 | 70.2/60.8 | 89.2/83.4 |
| | | | | B | 91.58 | 81.8/75.7 | 91.7/88.1 | 95.9/92.5 | 68.6/60.6 | 88.9/82.6 |
| `10mb` | d=384, wide=768, cacacacaca, pair=224, pair_wide=448 | 4,824 | B1, 1, 51,800 | A | 92.34 | 83.7/76.3 | 92.9/89.1 | 95.7/92.4 | 71.2/62.6 | 90.5/84.5 |
| | | | | B | 92.35 | 82.7/77.1 | 92.0/88.4 | 96.1/92.6 | 69.7/62.3 | 89.2/83.0 |
| `2mb` | d=160, wide=320, cacaca, char=32, trigram=128, D=160, pair=128, pair_wide=256, pair_blocks=2 | 708 | Z7a, 0, 59,200 | A | 88.65 | 81.0/70.4 | 90.4/85.3 | 95.6/91.9 | 69.8/58.3 | 87.2/79.9 |
| | | | | B | 88.72 | 79.8/70.3 | 89.3/83.7 | 95.9/91.8 | 68.2/57.9 | 86.4/78.1 |
| `1mb` | d=112, wide=224, cacaca, char=32, trigram=96, D=128, pair=80, pair_wide=160, pair_blocks=2 | 379 | Z3k, 0, 33,500 | A | 86.57 | 78.4/66.9 | 88.2/81.5 | 94.3/90.6 | 67.0/55.3 | 85.2/76.0 |
| | | | | B | 86.58 | 76.9/66.8 | 87.2/79.7 | 94.6/90.6 | 66.4/55.8 | 84.1/74.4 |
| `5mb-first` | d=256, cacacaca (as before) | 2,058 | LR0, 0, 36,000 | A | 88.91 | 79.8/70.3 | 90.1/84.1 | 94.3/90.5 | 68.0/58.0 | 87.6/79.5 |
| | | | | B | 88.88 | 79.7/69.9 | 89.2/82.8 | 94.0/90.2 | 67.5/56.8 | 86.7/77.8 |
| `5mb-second` | the same | 2,070 | M0, 0, 36,000 | A | 90.25 | 82.2/72.3 | 91.2/85.8 | 95.8/91.7 | 70.4/60.1 | 88.6/80.7 |
| | | | | B | 90.26 | 81.0/72.4 | 90.6/85.6 | 95.9/92.6 | 69.3/60.1 | 88.0/80.5 |
| `10mb-first` | d=384, wide=768, cacacacaca, pair=224, pair_wide=448 | 4,832 | B0, 0, 36,000 | A | 91.09 | 83.7/73.2 | 92.1/87.2 | 95.1/91.8 | 72.5/60.3 | 89.7/82.4 |
| | | | | B | 91.24 | 82.5/74.8 | 91.4/86.8 | 96.1/92.6 | 70.6/61.6 | 89.1/81.6 |

`5mb-first`, `5mb-second` and `10mb-first` are early sets that packages may have been built with. The first five are final. All run in today's engine without a change.

## Which one to use

- `5mb` or `5mb-alike`: if a package offers the reader places from another list that are spelled like the query, try both. With the 8 places spelled most alike added to its candidates, `5mb` falls from 91.9 to 84.4 on half A, and `5mb-alike` from 91.6 to 91.4. `1mb` falls too, from 86.5 to 81.1. `10mb` stays at 92.2, and `2mb` goes from 88.4 to 87.0.
- For a 10 MB package, start from `5mb` too. With the full memory (`sound=18 check=10 named=0`) both score 94.8 on dev, at 5,757 KB with `5mb` and 8,517 KB with `10mb`. Alone, `10mb` is 0.3 to 0.4 better, about as far apart as two seeds. It also takes longer per query (p95 28 ms against 19).
- Every place is worth more than a bigger model. Without a memory, `1mb` with all places scores 88.3 on dev at 1,795 KB, and `2mb` without the places under 500 people scores 85.3 at 1,935 KB. `2mb` with all places scores 90.2, but takes 2,124 KB.

Each package needs its own judge, fitted after the weights go in. `forward/lab/package.sh` does that. The ones it fitted are in `forward/lab/work/packages`.

`names.tsv`: other names our places might go by, written by a language model trained on `data/train` alone (`forward/lab/invent.py`). Columns: GeoNames id, times written, 1 if romanised, text.
