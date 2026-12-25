# The final forward packages

`<size>/dist` is the release that people install. It stores every name we have, held-out ones too, so `bench/score.ts` must never score it. `bench-<size>/dist` is the same package with only the names in `data/train`, and is the one the benchmark may score. `table-<size>/dist` is the best package without a model at that size.

## Scores

Measured on 24 December 2026. Dev is `bench/score.ts <bench package> dev-large`, 90,000 rows, and the lead is paired, row by row, against the table beside it. The other rows are the tuning halves, asked of the release. Nothing held or sealed was scored. "Table" is `table-<size>`, so at 10 MB it has villages, but the lead there is over the table without them (88.9).

| | 1mb | 2mb | 5mb | 10mb |
|---|---|---|---|---|
| Size of the release, KB after brotli | 996 | 1,996 | 4,995 | 7,593 |
| **Dev, forwardMean** | **74.1** | **91.1** | **95.3** | **95.7** |
| Table without a model | 70.8 | 81.9 | 88.9 | 88.8 |
| Lead over the table, 95% range | 3.0 to 3.6 | 8.9 to 9.5 | 6.1 to 6.6 | 6.5 to 7.0 |
| Real searches, first 441 | 363 | 377 | 379 | 380 |
| Table | 366 | 376 | 378 | 385 |
| Real searches, all 7,933 | 5,022 | 5,665 | 5,815 | 5,853 |
| Table | 4,795 | 5,199 | 5,237 | 5,244 |
| Non-places answered, first set (232), added set (295) | 6, 65 | 5, 61 | 6, 58 | 5, 61 |
| Table | 69, 79 | 71, 86 | 73, 88 | 71, 81 |
| Real places found, first set (103), added set (168) | 93, 154 | 100, 161 | 101, 162 | 101, 161 |
| Table | 82, 134 | 87, 137 | 88, 138 | 88, 137 |
| Real addresses in 37 countries, by address, by town (`packs/judge`) | 67.6, 40.1 | 75.1, 50.6 | 76.6, 51.0 | 77.1, 51.5 |
| Table | 66.7, 41.2 | 71.0, 47.1 | 71.7, 47.5 | 71.9, 47.5 |

The misses on the first set of blanks were read while the judge was built, so quote the added set: about one non-place in five still gets an answer. At 1 MB the model earns less than anywhere else. The table finds 3 more of the first 441 real searches, which is within chance, and 1.1 points more addresses by town, but it answers eleven times as many of the first set's non-places.

In workerd and Chromium (`bench/runtime/measure.ts`, 4 cores, medians of 5 starts):

| | 1mb | 2mb | 5mb | 10mb | 10mb-villages |
|---|---|---|---|---|---|
| Open, ms, workerd (range) | 469 (422-520) | 568 (562-597) | 783 (777-824) | 781 (772-798) | 783 (742-789) |
| Open, ms, Chromium (range) | 560 (526-631) | 637 (630-718) | 936 (872-970) | 846 (794-882) | 878 (853-898) |
| Held in workerd, MB, limit 128 | 50 | 77 | 107 | **121** | **128, too much** |
| First search, then median and p95, ms, workerd | 55, 3.4, 8.3 | 50, 6.0, 12 | 65, 13, 27 | 66, 16, 31 | 64, 16, 31 |

Every release opens within a second and stays under 128 MB, but 10mb has only 6 or 7 MB to spare for everything else in the Worker, so take 5mb there. Modal's machines differ by 30%: the same package opened in 592 ms on one and 943 on another. Nothing ran on Cloudflare itself.

## What each package holds

| | 1mb | 2mb | 5mb | 10mb |
|---|---|---|---|---|
| Weights | tiny64, 152 KB | small2L, 434 KB | 5mb-alike, 2,067 KB | 5mb-alike |
| Places | 156,000 | all 237,941 | all | all |
| Other names in the table | 2,000 | 80,000 | 382,000 of 725,000 | all 725,000 |
| Memory of names by sound | none | none | none | 806,000 names |
| Coordinates | 11 bits | 11 bits | 14 bits | 14 bits |

The rest is the same in all: the engine, the judge, the word lists and readings of Chinese characters, about 45 KB. 10mb stops at 7.6 MB, because there are no more names to store and nothing else we tried earns its bytes. `10mb-villages` is the same package with 979,000 villages in 2,400 KB, 9,992 KB in all. It breaks the memory limit of Workers, so **it's for browsers only**.

## What each part earns

All on dev-large and paired, unless it says otherwise.

**The new weights win at 5 and 10 MB and lose at 1 and 2.** Each trial had its own judge. "Before" is the package of 16:24, with mid5L at 5 and 10 MB and small2L at 2.

| Size | Weights | Dev | Lead over the package before | Real searches, all 7,933 (before) | Non-places, first and added (before) |
|---|---|---|---|---|---|
| 5 MB | **5mb-alike** | 95.3 | +0.5 (0.3 to 0.7) | 5,820 (5,804) | 7, 58 (4, 63) |
| | 5mb | 95.4 | +0.6 (0.5 to 0.8) | 5,694 | 6, 68 |
| | 2mb, 4,633 KB | 94.8 | 0.0 (-0.1 to 0.2) | 5,698 | 3, 68 |
| | a3, the old ones | 91.5 | -3.3 (-3.6 to -3.1) | 5,602 | 11, 84 |
| 10 MB | **5mb-alike** | 95.7 | +0.4 (0.3 to 0.5) | 5,848 (5,800) | 7, 65 (3, 59) |
| | 5mb | 95.8 | +0.5 (0.3 to 0.6) | 5,797 | 5, 69 |
| | 2mb | 95.2 | -0.1 (-0.2 to 0.1) | 5,827 | 4, 71 |
| | a3 | 93.5 | -1.8 (-2.0 to -1.6) | 5,748 | 9, 81 |
| 2 MB | small2L, kept | 91.1 | | 5,659 | 5, 62 |
| | 2mb | 90.8 | -0.3 (-0.5 to -0.1) | 5,584 | 6, 66 |
| | 1mb | 90.8 | -0.3 (-0.5 to -0.1) | 5,714 | 8, 73 |
| 1 MB | tiny64, kept | 74.1 | | 4,945 | 6, 70 |
| | 1mb, with 100,000 places | 70.2 | -3.9 (-4.2 to -3.6) | 4,743 | 5, 64 |

- Against the same build with a3, the old weights, `5mb-alike` leads by 3.8 at 5 MB (3.6 to 4.0) and 2.2 at 10 MB (2.0 to 2.4). a3 is too big for 1 and 2 MB.
- `5mb` is a tenth better than `5mb-alike` on dev, but finds 126 fewer real searches at 5 MB and 51 fewer at 10. Its reader never practised on places spelled like the search, and this package's list is full of them. So real searches decided.
- At 1 MB the 1mb weights leave room for only about 100,000 places. The build stops at 120,000.

**The memory** earns 0.4 on dev at 10 MB (0.3 to 0.5) and nothing on real searches, for 4 MB of a Worker's memory and 1.3 MB of download. A finer one (`sound=18 check=10 named=0`) takes 820 KB more and changes nothing (95.7 both).

**Villages earn little, now that they do no harm.** The old rule asked them whenever the judge was below 0.5. Among 1.7 million names there's one for most words, so 9 of 232 non-places were answered instead of 3. Now they're asked below 0.1, and never when an everyday word is in the search (`DOUBT` in `forward/both/src/elsewhere.ts`). With and without them, at 10 MB:

| | Dev | Real searches, only with, only without | Non-places right, only with, only without |
|---|---|---|---|
| Benchmark package | 0.0 (-0.1 to 0.0) | 3, 0 (p 0.25) | 12, 1 (p 0.003) |
| Release | | 3, 0 (p 0.25) | 4, 3 |

The non-places improve because villages answer some of the invented names that set the cut-off, which moves it up. They were left out of `10mb` all the same: with the memory they hold 128 MB, and in place of it they cost 0.4 on dev and win nothing on real searches (73 only with, 82 only without). At 5 MB, 500 KB of them in place of other names cost 0.5 on dev (0.4 to 0.5) and won nothing either. At 1 and 2 MB there's no room. The rule was chosen on the tuning halves.

They aren't candidates for the judge. A store gives a position and no name or number in our list, so the encoder can't read them and the judge has nothing to weigh. The judge only decides whether they're asked.

**For the table, villages help at 10 MB:** 385 of the first 441 real searches instead of 378, and 0.5 (0.3 to 0.8) on the mean over kinds, for 0.1 on dev. At 5 MB, 1,000 KB of them won 2 of the first 441 and lost 1 of all, so `table-5mb` goes without.

## Making them again

```sh
forward/final/make.sh 1mb 2mb 5mb 10mb      # or 10mb-villages. Run on the Mac, everything happens on Modal, in 10 to 15 minutes
cloud/get forward/final/5mb/dist
forward/final/show.sh release-5mb           # in a cloud job: the scores that it left in work/scores
```

It builds the benchmark package with a judge of its own, then the release with the same judge, copies both here, and scores them. The judge can't learn on a release, because it has to practise on names that nothing in its package has seen. `forward/both/NOTES.md` explains that and how a search is answered. The table packages are copies of `forward/table/<size>/dist`, except at 10 MB:

```sh
cloud/run note=table -- 'forward/final/table.sh 10mb data/villages/benchmark-local-5000.bin forward/final/table-10mb'
```

- **The weights are only on the volume:** `data/weights/5mb-alike.pt`, and `tiny64.pt` and `small2L.pt` in `forward/both/work/weights`. Nothing here can be rebuilt without them.
- Rebuilding 1 and 2 MB from scratch gave the dev scores of the packages of 16:24 again, to the tenth of a point.
- **`10mb` and `bench-10mb` are the villages build with villages.bin taken out and bundled again** (`without.sh`), which comes to the same as `make.sh 10mb`. That exact command hasn't been run. `10mb-villages` was put together again from the same files after it was measured.
- `trial.sh` and `score.sh` try another split. `villages.ts` replays rules for asking the villages. `smoke.ts` prints a few answers.

## Known faults

- **About 20% of non-places in the added set are answered**, at every size. The owner wants under 5%. Mostly people and things named after places, and everyday words in languages with short lists.
- **Names in Chinese characters are often read as somewhere far away.** The 5 MB release puts 東京都渋谷区 in Nishi-Tokyo, 馬籠 in Malaysia (0.85), and the 1 MB one puts the first in Kagoshima (0.98). The judge is so sure of such answers that villages with local names are hardly ever asked.
- **An answer always comes back**, however unsure: "asdfgh" is a town in Kyrgyzstan with a confidence of 0.00. Callers have to cut. Each package's own cut-off, which 5% of invented names pass, is 0.26 at 1 MB, 0.22 at 2, and 0.13 at 5 and 10.
- **"Bavaria" is Munich**, because these packages only know towns. `extras/areas` adds areas.
- **French addresses with a postcode and no town** are right in 36% of cases at 5 MB.
- **The guesses in `data/weights/names.tsv` aren't used.** PLAN.md has a trial where they gained 8 points on unseen Latin names of dev. That would lift the benchmark packages, and by its own account can't show what it does for a release.
- **At 10 MB the new weights may answer slightly more non-places** than the package of 16:24: 7 and 65 against 3 and 59 (p 0.09, benchmark builds), and they hold 121 MB instead of 110. That one is still in `forward/both/10mb`.
- The table rows above hold only the names in `data/train`, while the releases hold all, so the real searches flatter the releases a little. The benchmark builds come within 6 of 7,933, so it's not much.
- 5mb and 10mb rest on one training run and one fit of the judge each.
- The judges were fitted on Modal's CPUs with a fixed seed. Built again, 2 MB scored the same everywhere, and 1 MB the same on dev but 77 of 7,933 more real searches. So expect small differences, not identical files.
