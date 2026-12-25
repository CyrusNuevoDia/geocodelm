# Reverse encoder: a learned border codec

Coordinates to town, region and country. Five small networks, trained from scratch, know how borders run. The files hold only what the networks get wrong.

## How it works

The world is 7,430 land tiles of about 156 km. Each tile is a lattice of points that doubles in density up to 11 times, down to 76 m. At every new point a network scores each town, region or sea that could hold it, from the labels already known around the point, the way to each town's centre, its population and how fine its borders go. Those scores become probabilities, and a range coder stores the true label at the price the network sets. The training loss is therefore the file size.

- **Where detail goes:** each town has a depth from the people and land its label covers. A cell splits only where labels differ and the two sides are worth the bits, so spacing goes with 1 / sqrt(people per km2).
- **Between lattice points** a fifth network reads the 24 nearest lattice labels and picks one. It draws borders finer than the lattice for no bytes.
- **Towns left out** (1 and 2 MB) become free choices: the encoder takes the likeliest nearby label of the right region, which costs almost nothing.
- **Decoding is lazy:** a query decodes its tile, level by level, and stops when finer levels can no longer change the answer there (`settled` in `src/codec.c`). Up to 32 MB of tiles stay cached.
- **The same C** runs natively to encode and in WASM to decode. Float results must match to the bit, so it is built with `-ffp-contract=off` and calls no maths library. `pack.py` decodes every tile and compares, and `check.ts` compares the shipped WASM with the native answers.

This replaced the suggested design (a learned code per town, as in DeepSDF). Neighbouring towns share a border, and separate codes pay for it twice, while a lattice stores it once. I didn't build the per-town codes, so that is an argument and not a measurement.

## Scores on the judge's dev points

`T` is `reverse/table`, from its own NOTES.md. Percent right by population, then town by land area and near borders.

| Size | KB | Country | Region | Town | Headline | T headline | Town by land (T) | Town near borders (T) |
|---|---|---|---|---|---|---|---|---|
| 1mb | 998 | 100 | 99.4 | 94.1 | 97.8 | 97.9 | 89.4 (89.9) | 63.1 (65.7) |
| 2mb | 1,981 | 100 | 99.6 | 96.7 | 98.8 | 98.9 | 93.3 (96.6) | 77.5 (82.2) |
| 5mb | 4,906 | 100 | 99.7 | 98.8 | 99.5 | 99.5 | 99.5 (98.7) | 94.5 (95.2) |
| 10mb | 9,858 | 100 | 99.7 | 99.1 | 99.6 | 99.6 | 100 (99.5) | 97.9 (98.0) |

**That's a tie, not a win.** 1,600 points put about half a point of noise on town, and no headline differs by more than 0.1. At 1 and 2 MB the table is ahead on every town column. Held points were never scored. The networks have not beaten a plain table here.

## Speed

In workerd on a free server core (`bench/runtime/README.md` has Chromium and memory too).

| Size | Open | First query | Query p50 | p95 | `label()` over the world | over France |
|---|---|---|---|---|---|---|
| 1mb | 0.13 s | 0.36 s | 4.6 ms | 24 ms | 81,000 points/s | 612,000 points/s |
| 2mb | 0.10 s | 0.46 s | 7.1 ms | 44 ms | 39,000 | 398,000 |
| 5mb | 0.14 s | 14 ms | 12 ms | 94 ms | 14,000 | 134,000 |
| 10mb | 0.20 s | 21 ms | 20 ms | 167 ms | 6,000 | 83,000 |

**`reverse/table` answers in 0.01 to 0.2 ms, 100 to 1,000 times faster, with the same score.** This design can't catch up, because every lattice point is decoded with odds that depend on the ones before it.

- At 1 and 2 MB the town names are decoded when the first one is asked for, which used to take most of the start. It empties the tile cache once.
- **At 5 and 10 MB a cold query near a dense border misses the 50 ms target.** It has to decode a 156 km tile. Later queries in that tile are lookups.
- `label()` meets 200,000 points/s only at 1 and 2 MB, and only when points share tiles.
- WASM memory was 41 to 50 MB after 300 queries across Europe, at every size.

## Rebuild

In the cloud (`cloud/run`), from this folder, with `PY=python`. It reads `../labels` and downloads nothing.

```sh
./wasm.sh                                              # work/codec.dylib and work/codec.wasm
$PY pack.py 1mb weights/1mb.npy                        # 1mb/dist, 1 minute, prints where the bytes go
$PY pack.py 2mb weights/2mb.npy
$PY pack.py 5mb weights/5mb.npy                        # 2 to 4 minutes
$PY pack.py 10mb weights/5mb.npy                       # never trained for this size
node check.ts 5mb                                      # right after that pack: shipped WASM against the native encoder
node test/speed.ts 5mb
test/workerd.sh 5mb                                    # the package in Cloudflare's runtime
(cd ../.. && node bench/reverse.ts reverse/encoder/5mb dev)
```

`check.ts` compares with the answers of the **last** pack, so run it before you pack another size. `config.py` holds each size's settings, and `finest` sets the bytes: 0.1 more is about 25 KB at 1 MB, 70 KB at 2 MB and 170 KB at 5 MB.

## Train a size

The 1 and 2 MB networks were trained on their own size. 5 MB uses the first good set, trained on an older rule for where detail goes, and 10 MB borrows it.

```sh
$PY collect.py 10mb 8                                  # work/records-10mb.npy, about a minute. 8 = one decision in eight, else memory runs short
$PY train.py 10mb 7 weights/10mb.npy cpu weights/5mb.npy     # 7 minutes, starts from the 5 MB set
$PY sweep.py weights/10mb.npy 10 10mb 10mb,finest=13.2 # size and accuracy from every tenth tile. Reads about 5% low
$PY pack.py 10mb weights/10mb.npy finest=13.2          # then put the finest you settle on in config.py
```

For 1, 2 or 5 MB, swap the size and use one decision in 3, 4 or 5. Records depend on `towns`, `land`, `low` and `coast`, so collect again after changing those. Training on 4 CPU threads (`cpu` for `mps`) takes about as long to flatten out.

## What was tried

- **Counting people by drawn label** (`Atlas.crowd`): the biggest gain at 1 MB. District populations sit inside city populations, so ranking towns by census figures kept towns nobody's point lands in. At 60,000 towns the share of people covered went from 90.3% to 97.4%, and the 1 MB headline from 95.8 to 97.8, with more detail and new weights in the same step.
- **Depth in half levels, from people per km2:** borders 5% smaller at equal accuracy.
- **Networks trained for the size:** borders at the 1 MB settings take 548 KB with their own weights, against about 608 KB with the 5 MB weights (an estimate from every sixth tile). At 2 MB it is 1,349 KB against 1,385 KB, both estimates.
- **Networks three times wider** (`H1=96 H2=32`): no gain on fine levels after 1,000 steps (0.2921 against 0.2926 bits), and the coarse ones overfit. 18 KB of weights is enough for these inputs, so better inputs matter more than more weights.
- **Changing unlikely labels to save bits:** worse than going a little coarser. 3,020 KB and 98.54% against 3,272 KB and 98.80%.
- **Mixing eight contexts for names:** 475 KB against brotli's 549 KB, but it costs most of the open time. 1 and 2 MB use it, 5 and 10 MB ship plain names.

## Limits

- `check.ts` passed in full for 1 MB. For 2 MB it was seen to pass on three of its four sets, and for 5 MB on the land points of an earlier build (`finest` 11.4). The 5 and 10 MB packages here were only scored, though every pack also checks natively that each tile decodes back.
- Where Overture has no town area (Karachi, for one) `city` is null, and the answer is the region or country. The judge doesn't ask about these. `reverse/table` answers them from a circle around the centre.
- The coast is only drawn to about 2.4 km (5 km at 1 and 2 MB), and sea within 4 km of land counts as land.
- `confidence` is the network's odds for the last lattice step and hasn't been checked against real error rates.
- At 1 and 2 MB a point in a town that was left out gets the likeliest kept neighbour, so it can name the wrong town where "none" would be honest.
- Tested in Node and workerd, not in a browser page.

## Next

1. Train on 10 MB and fresh 5 MB records. Both use weights from an older setup.
2. Split fine levels into a stream per quarter tile, to bring the cold p95 under 50 ms. It costs a few bytes per stream and some context at the seams.
3. Give the networks the shape of the border so far (its direction over the last few cells). Fine edges cost 0.29 bits each, and there are about three for every fine centre.
4. Combine with `reverse/table`: its line drawing and this network's odds for who sits on each side.
5. Add centre circles for places with no town area, as `reverse/table` does.
