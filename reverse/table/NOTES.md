# Reverse without a neural network

A compressed map. Every town, region and country border is one shared network of lines, drawn with as few points as pay for themselves. A query finds which side of the nearest line it's on. There is no distance rule and nothing learned.

## Rebuild

```sh
build/all.sh                                  # everything, 10 minutes: cloud/run cpu=16 memory=48 minutes=40
node bench/reverse.ts reverse/table/1mb dev   # from the repo root
node build/check.mjs 1mb work/1mb             # names round trip, label() agrees with reverse()
```

To change one size, run its `size` line in `build/all.sh` by hand. That takes 30 s (1 and 2 MB) to 3 minutes (10 MB).

## How it works

1. `build/raster.py` asks `Labels().label()` for a label per cell, but only in blocks that an outline passes through: 666M cells of 110 m, or 1.4 billion of 55 m for the 5 and 10 MB sizes. This is what makes the topology easy. Overture's outlines don't share vertices, but raster cells always do.
2. `build/trace.cpp` turns the raster into a planar graph: faces, junctions, and chains between junctions.
3. `build/plan.cpp` prices everything in one currency, the share of answers lost plus a fixed cost for every bit.
   - It gives away faces that cost more bits than they earn, smallest first. That is how small towns get dropped: they become "in no town" or join a neighbour.
   - It redraws every chain by dynamic programming over which points to keep, on the lattice that suits that chain.
   - A km2 is worth its people (the judge's sampling recipe, my own seeds) plus a little for land (`BETA`), sea (`SEA`) and people outside every town area (`ELSEWHERE`).
4. `src/codec.h` writes the graph with an adaptive arithmetic coder, about 13 bits per drawn point including topology, labels and levels. Reader and writer are the same function, so they can't drift apart. Towns are numbered in the order the drawing meets them, so naming a face costs 2-3 bits.
   At 5 and 10 MB, `build/quicken.cpp` then rewrites the moves of the pen (`Quick` in `src/codec.h`): the same moves, with fixed odds per context instead of adaptive ones, in two interleaved rANS streams. They decode twice as fast for 0.6% more bytes. It reads its own output back and stops if a point, chain or label differs. 1 and 2 MB have no room for it.
5. `src/text.h` codes names by mixing four context models. They take 11% less than brotli does.
6. The reader is C++ compiled to 70 KB of WASM (13 KB compressed). It builds a grid of 0.2 degree cells and answers from there.

Cities that stand in no town area (Karachi, Mumbai, Tehran, Bogotá, 880 million people in all) aren't in the benchmark. They answer for a circle of 3.5 km x (people / 100,000)^0.45, from 100,000 people at 1 MB, 50,000 at 2 MB, 10,000 at 5 MB and 1,000 at 10 MB. **These circles are a guess, and nothing measures them.** Their `confidence` is a flat 0.5 for that reason.

## Scores on the judge's dev points

| Size | KB | Country | Region | Town | Headline | Town by land area | Town near borders |
|---|---|---|---|---|---|---|---|
| 1mb | 995 | 99.9 | 99.5 | 94.2 | 97.9 | 89.9 | 65.7 |
| 2mb | 1,996 | 99.8 | 99.6 | 97.3 | 98.9 | 96.6 | 82.2 |
| 5mb | 4,983 | 99.9 | 99.7 | 98.8 | 99.5 | 98.7 | 95.2 |
| 10mb | 9,209 | 99.9 | 99.8 | 99.0 | 99.6 | 99.5 | 98.0 |

With 1,600 points by population, town is good to about half a point. Held points were never scored.

`build/all.sh` ran from start to finish in the cloud on 24 December at 15:34, in a throwaway copy. Each `map.bin` came out within 400 bytes of the shipped one but not identical, since the compiler and Python there aren't the ones that made these packages. I didn't score the copies.

## API

`open()` or `create(files)` returns `{ reverse, label, towns, town }`. `city` is null in no town, and then `name` is the closest town within 30 km, or the region. Both calls return "nothing" at sea, except within 2 km (5 and 10 MB), 4 km (2 MB) or 5 km (1 MB) of the drawn coast. In Workers, pass the imported `map.wasm` module: `create({ "map.bin": buffer, "map.wasm": module })`. The 5 and 10 MB packages also need `names.bin`.

`confidence` is the share of such answers that were right on my tuning points, not a figure for the one point. `lat` and `lng` are the town's centre, stored to about a fifth of its width. `population` is rounded to a doubling (1 MB, 2 MB) or half of one.

## What each idea scores for its bytes

On 60,000-187,000 tuning points of my own, drawn like the judge's "by population" (`build/samples.py`, other seeds). Percent right.

| Idea | KB | Country | Region | Town | Mean |
|---|---|---|---|---|---|
| Closest centre, 20,000 towns | 154 | 99.3 | 93.7 | 57.6 | 83.5 |
| Same, reach grows with people^0.3 | 154 | 99.3 | 95.0 | 65.3 | 86.5 |
| Same, 60,000 towns | 454 | 99.6 | 96.3 | 71.2 | 89.0 |
| Same, 127,387 towns | 931 | 99.6 | 96.5 | 72.9 | 89.7 |
| Raster of 0.1 degrees | 534 | 97.0 | 93.1 | 60.4 | 83.5 |
| Raster of 0.05 degrees | 1,095 | 98.3 | 96.1 | 74.9 | 89.8 |
| Raster of 0.025 degrees | 2,150 | 99.1 | 97.8 | 85.5 | 94.1 |
| **Borders**, 63,718 towns | 994 | 99.85 | 99.51 | 94.43 | 97.93 |
| Borders, 113,750 towns | 1,994 | 99.93 | 99.80 | 97.94 | 99.22 |
| Borders, 126,756 towns, 55 m raster | 4,970 | 99.89 | 99.82 | 99.07 | 99.59 |
| Borders, 128,020 towns, 55 m raster | 9,155 | 99.97 | 99.91 | 99.31 | 99.73 |

Centres use one power for the world, not one per country, and their sizes are estimates: brotli for names plus 3.2 bytes a town. The rasters are runs plus brotli, not a tuned context coder. Both would improve with work, but they start 8 points behind borders at 1 MB. `build/compare.py` reruns them.

## Tried

- Power for centres: 0.3 beat 0.4 and 0.5 at every size on these points.
- Land weight (`BETA`) 0.1 or 0.35 instead of 0.2: at the same size the headline moves less than 0.1. More land weight buys 1.3 points of town by land area.
- Pricing borders at 0.8 or 1.25 of their cost when merging: same curve.
- Finer thinning before the dynamic programming (`THIN=0.25 WINDOW=40`): no better, twice as slow.
- Letting the writer pick each chain's lattice knowing its price, plus coding parts along a Hilbert curve: about 4% smaller.
- Seven name contexts instead of four: 1% smaller names, twice the time.
- Coding names at 5 and 10 MB: 60 KB smaller, but a third of the startup. They ship as plain text there and count at their brotli size.
- The 55 m raster at 5 MB: same score as the 110 m one on my points. It matters at 10 MB.

## Limits

- **Strips 0.2 degrees thick have a wrong country** (`WRONG-STRIPS.md`). The reader here still has that fault, and `reverse/final` has the repaired one.
- `src/locate.h` changed at 14:47: `segments` is now `runs`, `corner` is `corners` and filled on demand. `page/reverse.sh` patches the old text and will stop with an assertion until it's updated or uses `reverse/final`.
- `map.bin` has a head of 56 bytes instead of 48 since 14:49, so older files don't open with the new reader.
- No segment may be longer than 8,000 units (4 degrees). Coordinates keep 16 bits in memory, and `width()` in `codec.h` stops at 8,191 steps. Longer segments don't fail, they draw the border somewhere else. This happened: straight borders such as Alberta's put 0.7% of the world's land in the wrong region until `shape()` in `plan.cpp` split them. If the land region score ever drops, look here first.
- The 2 MB package has only 4 KB to spare, so check the size after any change.

- Startup in workerd on a free server core: 0.35 s at 1 MB, 0.68 s at 2 MB, 0.47 s at 5 MB and 0.61 s at 10 MB (0.79 s on a slower machine). At 1 and 2 MB nearly half of it is names. They could wait for the first query, as `reverse/encoder` does, if a start ever gets too slow.
- Memory held: 36, 48, 58 and 80 MB. `bench/runtime/README.md` has the full table.
- The unmapped fifth of the world has regions and countries only, plus the circles.
- A town split between two regions is stored twice (about 100 at 1 MB).
- At 10 MB the remaining errors are mostly within 250 m of a border, where the outlines themselves are only good to 55 m.
- `open()` ran in a browser page at 1 and 10 MB, and `create()` in workerd at 1 MB only.

## Next

- Draw the unmapped cities properly: find outlines for the 219 above 500,000 people.
- Price the merge step again after chains have joined. It now uses the cost of the small pieces, which is too high.
- Split the borders by hemisphere or tile and decode on demand, so 10 MB starts as fast as 2 MB.
- Give each answer its own confidence from its distance to the nearest line.
