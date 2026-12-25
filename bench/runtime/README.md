# Speed and memory where the packages will run

Every finished package now stays inside the limits of Cloudflare Workers: 1 second to start, 128 MB of memory, 10 MB compressed. The closest calls are memory in `forward/encoder`, which holds 123 to 126 MB and may pass 128 for a moment while it opens, and `forward/both/10mb`, which holds 121 MB and opens in 0.80 s in workerd (0.88 at worst) and 0.97 in Chromium.

```sh
cloud/run cpu=4 memory=8 minutes=10 note=runtime -- 'node bench/runtime/measure.ts reverse/table/5mb'
cloud/run cpu=4 memory=8 note=runtime -- 'node bench/runtime/same.ts reverse/table/5mb <older dist folder>'   # same answers?
```

Give each package its own job, because Modal then gives each a container with nothing else in it. `profile.mjs` sums a `node --cpu-prof` recording by function.

## Results, 24 December 2026

Milliseconds and MB. Chromium 161.0.8219.4 and workerd 2026-12-16, 4 cores, 8 GB, AMD EPYC (Milan or Genoa, whichever Modal gave).

| Package | In | KB | Open, median of 5 (range) | First query | p50 | p95 | Peak while opening | Held | `label()` world, France (1,000/s) | Pace |
|---|---|---|---|---|---|---|---|---|---|---|
| reverse/table/1mb | workerd | 995 | 347 (346-361) | 0.5 | 0.02 | 0.11 | 34 | 36 | 10,342, 5,277 | 242 |
| | Chromium | | 366 (337-369) | 0.6 | 0.01 | 0.09 | 43 | 37 | 9,419, 5,144 | 238 |
| reverse/table/2mb | workerd | 1,996 | 675 (599-728) | 0.7 | 0.01 | 0.12 | 44 | 48 | 8,737, 2,018 | 256 |
| | Chromium | | 650 (625-706) | 0.5 | 0.02 | 0.05 | 53 | 48 | 7,234, 1,950 | 246 |
| reverse/table/5mb | workerd | 4,983 | 469 (464-471) | 0.8 | 0.02 | 0.11 | 48 | 58 | 8,740, 1,200 | 244 |
| | Chromium | | 429 (426-457) | 0.6 | 0.01 | 0.04 | 67 | 58 | 7,476, 1,216 | 234 |
| reverse/table/10mb | workerd | 9,209 | 612 (610-665) | 0.7 | 0.03 | 0.20 | 65 | 80 | 9,010, 1,020 | 208 |
| | Chromium | | 595 (563-632) | 0.6 | 0.01 | 0.04 | 94 | 80 | 7,304, 1,056 | 201 |
| reverse/encoder/1mb | workerd | 998 | 134 (118-143) | **360** | 4.6 | 24 | 45 | 46 | 81, 612 | 261 |
| | Chromium | | 141 (130-146) | 329 | 4.0 | 21 | 56 | 47 | 91, 701 | 234 |
| reverse/encoder/2mb | workerd | 1,981 | 104 (100-112) | **457** | 7.1 | 44 | 45 | 51 | 39, 398 | 199 |
| | Chromium | | 110 (106-115) | 389 | 5.6 | 35 | 59 | 51 | 49, 483 | 195 |
| reverse/encoder/5mb | workerd | 4,906 | 135 (115-158) | 14 | 12 | 94 | 40 | 60 | 14, 134 | 225 |
| | Chromium | | 152 (149-158) | 12 | 11 | 81 | 48 | 61 | 18, 177 | 216 |
| reverse/encoder/10mb | workerd | 9,859 | 195 (176-218) | 21 | 20 | 167 | 26 | 70 | 6, 83 | 254 |
| | Chromium | | 181 (180-199) | 14 | 16 | 125 | 64 | 71 | 8, 101 | 235 |
| forward/table/1mb | workerd | 999 | 292 (232-353) | 5.4 | 0.24 | 5.4 | 30 | 30 | | 209 |
| | Chromium | | 326 (278-568) | 5.8 | 0.13 | 4.9 | 58 | 29 | | 205 |
| forward/table/2mb | workerd | 1,994 | 390 (372-431) | 4.1 | 0.29 | 7.5 | 50 | 43 | | 245 |
| | Chromium | | 442 (387-467) | 4.1 | 0.20 | 6.3 | 81 | 41 | | 254 |
| forward/table/5mb | workerd | 3,939 | 434 (399-460) | 4.6 | 0.38 | 13 | 50 | 56 | | 250 |
| | Chromium | | 498 (480-523) | 4.6 | 0.35 | 11 | 100 | 49 | | 246 |
| forward/table/10mb | workerd | 4,003 | 303 (297-313) | 3.7 | 0.34 | 10 | 50 | 56 | | 199 |
| | Chromium | | 333 (330-354) | 3.3 | 0.25 | 9.0 | 98 | 49 | | 196 |
| forward/encoder/5mb | workerd | 4,972 | 480 (462-494) | 32 | 15 | 29 | 127 | **123** | | 244 |
| | Chromium | | 508 (500-581) | 29 | 12 | 21 | 159 | 119 | | 240 |
| forward/encoder/10mb | workerd | 5,787 | 516 (472-530) | 29 | 12 | 24 | 103 | **126** | | 253 |
| | Chromium | | 597 (517-632) | 28 | 9.6 | 18 | 164 | 122 | | 254 |
| forward/both/5mb, built 15:13 | workerd | 4,994 | 618 (606-623) | 51 | 8.2 | 20 | 82 | 102 | | 231 |
| | Chromium | | 681 (675-698) | 63 | 7.2 | 17 | 154 | 93 | | 221 |
| forward/both/10mb, built 15:27 | workerd | 7,443 | 795 (789-884) | 73 | 16 | 33 | 90 | **121** | | 255 |
| | Chromium | | 966 (941-976) | 114 | 13 | 25 | 179 | 109 | | 267 |

Pace is a fixed loop of integer work in milliseconds. **Machines differ by 30%, so compare rows by it**, and throw a run away when it's far above 260: one landed on a machine ten times slower (pace 2,300) and was repeated.

## What changed today

Answers are identical before and after: 304,000 points for each `reverse/table`, 10,000 for each `reverse/encoder` and 13,441 queries for each `forward/table`, all from dev or tuning halves or random. The `reverse/table` sizes also agree on 4.9 million grid points, three in every cell of its index, asked in shuffled order.

| Package, in workerd | Open before | Now | Held before | Now |
|---|---|---|---|---|
| reverse/table/5mb | 898 | 469 | 72 | 58 |
| reverse/table/10mb | **1,512** | 612 | 111 | 80 |
| reverse/encoder/1mb | 521 | 134, and 360 for the first query | 46 | 46 |
| reverse/encoder/2mb | **1,105** | 104, and 457 for the first query | 51 | 51 |
| forward/table/5mb | 303 | 355 | 59 | 56 |

The before and after of `reverse/table/10mb` ran on machines of pace 245 and 208. On one and the same machine Node opened it in 1,076 to 1,111 ms before and 568 to 597 after. The two `forward/table/5mb` figures come from one job of 3 runs, and their ranges overlap (302-357 and 335-356).

- **`label()` of `reverse/table` got slower where borders are dense:** France at 5 MB went from 1,474,000 to 1,200,000 points a second at the same pace, and 1 and 2 MB lost about 20 and 30%. That's the price of a smaller index, and even the slowest case, 780,000 for France at 10 MB, is four times the goal.
- `reverse/table` at 5 and 10 MB stores its border moves in a code that decodes twice as fast, for 13 and 54 KB more. 1 and 2 MB have no bytes to spare and keep the old code.
- `reverse/encoder` at 1 and 2 MB decodes town names when the first one is asked for.
- `forward/table` no longer keeps a second copy of its names and aliases in WebAssembly. That saves 3 MB there, and 18 MB in `forward/both/10mb` as rebuilt at 15:27, which leaves out the search that still needs one.

Most of the slow starts reported earlier came from a busy Mac. `forward/table` opens in under half a second here.

## reverse/encoder can't be made as quick as reverse/table

It ties the table's score (99.6 each at 10 MB on dev) and its queries take 100 to 1,000 times longer. A query has to decode a tile of 156 km through a network, one point after another, because each point's odds depend on the ones before. No tuning of the same design closes that gap. `label()` misses 200,000 points a second at 5 and 10 MB, and on a world map at every size. `reverse/table` does 0.8 to 10 million. Ship the table.

The 10 MB encoder does finish the judge now: `bench/reverse.ts` took 115 s for it on a free machine, against 11 s for the table.

## How it measures

- **A fresh process for each of the 5 runs.** The clock starts with the files in memory and stops when `create(files)` returns. In workerd that includes compiling index.js.
- **Queries:** 1,000, asked once each. Reverse: dev points where people live. Forward: half real searches from the tuning half, half `data/bench/messy.jsonl`. "First" is the median of five different ones.
- **workerd's clock only counts whole milliseconds**, so each timing starts on a tick and the rest is found by counting looks at the clock. Figures under 0.05 ms are noise there.
- **Held** is the JavaScript heap, buffers and WebAssembly memory after a forced collection. It's the nearest thing here to what Workers count, but workerd enforces no limit, so nothing was tested on Cloudflare itself. A Worker can't let go of the files it imports, so they count.
- **Peak** is resident memory above the idle runtime, polled every 3 ms. In workerd it can be lower than held, probably because imported files that nobody has read yet aren't resident.
- workerd sometimes dies with "Illegal instruction" on Modal's Intel machines. Run the job again.
- `forward/encoder` was measured at 14:38 and not since. `forward/both` is still being changed, so measure its final build again.

## Putting work off until the first query

`reverse/encoder` does this because 2 MB couldn't start within a second otherwise. `reverse/table` doesn't, because every size starts in time and the first query would then take a third of a second at 1 and 2 MB. If I remember right, Cloudflare's free plan allows a request only 10 ms of processor time, which a slow first query would break and a slow start wouldn't. Check that before choosing.

## Known fault, not fixed here

`reverse/table` still gives a wrong country in strips 0.2 degrees thick (`reverse/table/WRONG-STRIPS.md`, 0.48% of the map at 10 MB). My task was to keep every answer as it was. `reverse/final` is being built on the same code with a reader that fixes them, and its speed hasn't been measured.
