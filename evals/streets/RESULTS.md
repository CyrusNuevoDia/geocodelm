# Geocoding results

Start with the [deployed reader](#deployed-geocoding) for HTTPS performance and storage. The four-server tests measure [local performance](#native-macos-over-http) and [RAM](#server-memory-on-macos). [Interactive benchmarks](https://cyrusnuevodia.github.io/geocodelm/#benchmarks) · [Reproduction](README.md) · [Claim criteria](GOAL.md) · [Source preparation](sources/README.md)

## Earlier experiments

The 2 m combined files cleared 95% both ways on 1,000 areas with 24,698,240 mapped addresses. That result measures recovery of places already on a map. When the earlier map lacked the OSM object ID, forward accuracy fell to 73.76% and reverse to 60.56%.

For a known neighborhood, use a complete file if it fits and a smaller disk around the point of interest otherwise. For a photo with ordinary GPS uncertainty, show a street before promising a house number. At 10 m of Gaussian error per axis, street agreement was 91.74% and house agreement was 48.27%.

The [1.17 GB offline index](#all-four-engines-on-the-same-address-export) powers the local comparison. The [2.00 GB map](#one-file-for-offline-street-lookup) was a separate experiment.

Paths to local experiment files are relative to `datasets/streets/scratch/`. The datasets, individual responses and supplementary trials stay on the research drive.

The main audit (`reports/summary.json`) verified all 24 evidence checks. Of 54 performance targets, 39 passed and 15 fell short. Four comparisons tied the nearest-address baseline. One reverse variant trailed Capillary by two queries. Ten tests fell below 95% on newer addresses or addresses missing a city tag. The follow-up experiments below report their own outcomes separately.

## What passed in the first 1,000 areas

Each pair of rates gives the share of **all queries** first, then the **mean of area rates**. The second figure gives Vienna and a small town equal weight. The 100-area pilot is part of the 1,000.

| Combined 2 m | Pilot | Full panel |
| --- | ---: | ---: |
| Areas and countries | 100 in 37 | 1,000 in 37 |
| Complete queries / all OSM rows | 7,478,284 / 7,691,732 | 24,698,240 / 25,547,767 |
| Forward, number within 100 m | 97.27% / 98.23% | 97.83% / 98.61% |
| Reverse, street and number within 100 m | 96.27% / 98.37% | 96.76% / 99.15% |
| Forward hits | 7,274,389 | 24,162,557 |
| Reverse hits | 7,199,251 | 23,897,169 |
| Empty forward / reverse responses | 310 / 33 | 836 / 128 |
| Forward ≥95% | 93 | 948 |
| At most 1,000,000 bytes | 93 | 984 |
| Forward ≥95% and at most 1,000,000 bytes | 87 | 935 |
| Both ≥95% and at most 32,000 bytes | 25 | 423 |

The scorer excludes rows missing a street or number before testing. It counts every remaining empty answer, wrong number and distant point as a miss. The caller supplies a street and number inside one known area. The primary score uses no postcode. On the full panel, location alone got 24,302,129 right, the normalized number got 24,162,557, also requiring the normalized street got 24,162,209, and matching both strings literally got 24,022,309. The five candidates reached 24,517,382. Supplying a postcode where one was present raised first-choice hits to 24,295,616, including 16,118,855 of 16,220,237 postcode-bearing queries.

The [roster](sources/panel.py) started with GeoNames places of at least 20,000 people in the 41 register countries and matching November Overture polygons. Eligibility required 500 distinct OSM street-number pairs and 3,000 register pairs. Selection already favors well-mapped places. Of the 1,000, 792 boundaries were localities, 65 local administrative areas, 122 counties, 20 regions and one a dependency. The same street and number can refer to distant houses inside these boundaries. Counting distinct raw street-number pairs in each area gave 20,942,938 pairs in total. Repeated inputs force at least 317,361 misses on this distribution. The export trims whitespace and replaces control characters before scoring.

The pilot and expansion used fixed area IDs separate from 125 development areas. The main and extension roster hashes are in [GOAL.md](GOAL.md). They check membership and the saved order. The local run chronology has no external timestamp. The experiment reran the same rosters after codec and ranking work, so treat these results as a benchmark, with the separate time-based checks below as a test of transfer.

### Where the accuracy comes from

The combined files merge November 18 Overture register data with a December 6 Photon map export. The [import](sources/export.py) excludes range expansions and redundant locality aliases. The judge uses December 8 Layercake. The register included 55,259,539 complete rows out of 57,616,337 in the full panel. After merging sources and nearby duplicates, the file set contains 51,846,779 positions.

| Relationship to the earlier map | Requests | Forward hits | Reverse hits | Forward pooled / mean | Reverse pooled / mean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Same OSM type and ID anywhere | 24,691,685 | 24,157,722 | 23,893,199 | 97.84% / 98.65% | 96.77% / 99.21% |
| Unseen ID, 344 areas | 6,555 | 4,835 | 3,970 | 73.76% / 52.63% | 60.56% / 40.49% |
| Version 1 since December 7, 155 areas | 2,591 | 2,383 | 2,085 | 91.97% / 76.21% | 80.47% / 57.62% |

The last row is a separate date filter and overlaps the other rows. The overlap test includes every numbered centroid in the December 6 projection, even an interpolation or alias later excluded from the files. An unseen ID can still describe a house in a different OSM object or a national register. The small unseen subset is unevenly distributed. In the pilot alone it had 758 forward and 520 reverse hits from 1,398 requests.

## What fits in 32 KB

Keep the 2 m combined file when accuracy comes first. If the app doesn't use postcodes, the compact combined file recovered the same total number of houses in each direction for 6,376,516 fewer bytes across the 1,000 areas. The smaller map-only files traded away 5,753 forward hits and 39,326 reverse hits, but let another 253 whole areas fit the two-way target.

Small places dominate the count. The 690 compact map files passing both tests under the limit contain only 4,576,195 of 24,698,240 queries (18.53%). That share is 10.73% for the 423 combined files and 11.32% for the 437 compact combined files. On the 6,555 unseen IDs, the compact map recovered 1,620 forward and 1,382 reverse (24.71% and 21.08%). The combined file got 4,835 and 3,970.

Each row measures a real, independently decodable file per area. The size covers labels, positions, metadata and the checksum. It excludes the shared executable. All rates are pooled over 24,698,240 inputs. The last column counts areas with both rates at least 95% and a file at most 32,000 bytes.

| Layers and position cap | Total bytes | Median | p95 | Maximum | Forward | Reverse | Fit both |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Combined, 0 m | 168,552,137 | 57,749.5 | 614,557 | 10,761,017 | 97.833% | 96.757% | 208 |
| Combined, 1 m | 122,059,076 | 39,020.5 | 445,095 | 7,915,950 | 97.832% | 96.757% | 390 |
| Combined, 2 m | 114,036,141 | 36,054.5 | 417,039 | 7,623,375 | 97.831% | 96.757% | 423 |
| Combined, 5 m | 87,974,234 | 28,286 | 319,328 | 5,564,104 | 97.829% | 88.394% | 370 |
| Combined, 20 m | 67,939,607 | 23,561.5 | 233,321 | 3,796,224 | 97.811% | 39.807% | 0 |
| Compact combined, 2 m | 107,659,625 | 35,086 | 398,788 | 7,181,236 | 97.831% | 96.757% | 437 |
| Map only, 0 m | 74,142,753 | 29,917.5 | 224,559 | 2,868,373 | 97.809% | 96.597% | 496 |
| Map only, 2 m | 44,975,840 | 18,150.5 | 129,788 | 1,578,063 | 97.808% | 96.597% | 678 |
| Compact map, 2 m | 43,080,535 | 17,727 | 123,790 | 1,524,028 | 97.808% | 96.597% | 690 |
| Compact map, 99 m | 18,075,714 | 8,060.5 | 53,017 | 557,408 | 97.663% | 7.712% | 0 |
| Compact map, 102 m | 17,976,614 | 8,028 | 52,650 | 554,592 | 96.956% | 7.422% | 0 |

The reference preserves source coordinates to six decimal places. It gets the highest pooled forward score, 24,162,956 correct. At 2 m the combined file lost 399 forward and nine reverse hits relative to that reference. The compact combined file was the smallest tested configuration within the predeclared accuracy tolerances on both cohorts. The compact map at 2 m reached 97.27% forward and 95.99% reverse in the pilot and 98.54% and 98.86% by equal-area mean on the full panel. São Paulo was the largest combined file, New York City the largest compact map.

| Whole-area files | Within 32,000 bytes | Also ≥95% forward | Also ≥95% both ways |
| --- | ---: | ---: | ---: |
| Pilot combined at 2 m | 27 | 26 | 25 |
| Pilot compact map at 2 m | 53 | 48 | 47 |
| Full combined at 2 m | 440 | 429 | 423 |
| Full compact combined at 2 m | 454 | 443 | 437 |
| Full compact map at 2 m | 729 | 700 | 690 |
| Full compact map at 102 m | 895 | 835 | 0 |

The 102 m map was the smallest file set in the original sweep to clear the forward threshold on **both** cohorts. At 105 m the full panel still passed, but the pilot fell to 94.86%. Even the 102 m files moved some positions by 101.54 m. A forward match can survive that rounding under a 100 m scoring tolerance. Reverse usually picks a different house. Use the 2 m version for two-way lookup.

The [position encoder](positions.mjs) predicts the next point along a street and codes its displacement on a triangular grid. At 1–2 m it refines the grid near another source point, down to microdegrees for coincident locations. This keeps the point closer to its own reconstruction than to a different source position. The measured maximum displacement at 2 m was below 1.991 m. The 5 m and coarser settings in this sweep lack that protection. The [codec](codec.mjs) verifies the checksum when reading. The [benchmark](bench.mjs) independently checked every retained label and displacement after decoding. Compact files omit postcodes and merge two map provenance flags.

The unquantized register alone reached 85.89% forward and 72.18% reverse. Adding the available May 2023 OSM archives brought those to 94.30% and 86.13%. Those controls use the December 8 OSM export with the same case count, without the ID overlap columns. Six of 41 countries lacked the older archives. Source recency, geometry and coverage all differ across these comparisons.

### Trading a little precision for a whole area

A separate test tried to fit a complete compact map into 32,000 bytes by measuring the encoded file before choosing its resolution. Start at 2 m, then try a 3 m lattice and a 4 m lattice with protection around close neighbors. Use the first file that fits. Keep 2 m if none fit. The rule never sees the answers.

| Areas | Precision | At most 32 KB | Also ≥95% forward | Also ≥95% both | Total bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| 1,000 | 2 m | 729 | 700 | 690 | 43,080,535 |
| 1,000 | Size rule | 744 | 712 | 702 | 43,039,658 |
| 2,522 additional | 2 m | 1,987 | 1,883 | 1,861 | 73,112,284 |
| 2,522 additional | Size rule | 2,050 | 1,940 | 1,917 | 72,960,288 |

Across 3,522 areas, **2,619** passed both directions in 32 KB, up from 2,551. Those passing files contain 4,788,314 of the initial 24,698,240 cases (19.39%) and 13,465,241 of the next 39,235,198 (34.32%). The extra 68 fits used the same source labels. The rule changed 78 files, gaining five forward and three observed reverse hits overall. It lost 3,407 noisy house hits. Seventy of the 78 changed files did worse under 10 m noise. Among the 15 main-panel switches, the pooled loss was 0.288 percentage points despite being only 0.003 points over all 1,000. Keep 2 m for noisy GPS if the extra bytes are affordable.

The 3 m and 4 m files use a separate experimental decoder. The local `adaptive-confirmation` directory contains the patch, protocol, per-area CSVs and `lookup.mjs`, which accepts either file format. All 7,318 measured files passed hash checks. The 78 selected alternatives also passed checksum rejection and read tests on 2,882 decoded points. The original measured files and scores are unchanged.

### Can the combined files fit more towns?

For an app that needs both the register and the map, allow up to **3 m** when a complete file just misses the cutoff. Keep 2 m if that fits already or if no alternative fits. The builder tries larger tolerances in half-meter steps without consulting the answers. The table uses the compact files without postcodes. Each entry gives sizes within 32,000 bytes / also ≥95% forward / also ≥95% reverse at observed coordinates.

| Cohort | 2 m | Up to 3 m | Up to 4 m |
| --- | ---: | ---: | ---: |
| First 100 | 27 / 26 / 25 | 31 / 30 / 29 | 33 / 32 / 31 |
| Full 1,000 | 454 / 443 / 437 | 474 / 463 / 457 | 482 / 471 / 465 |
| Other 2,522 | 1,302 / 1,244 / 1,229 | 1,367 / 1,305 / 1,290 | 1,396 / 1,332 / 1,317 |

Across all 3,522 eligible areas, 3 m raised the number meeting both targets from 1,666 to 1,747. They covered 11,909,097 of 63,933,438 queries. Compared with 2 m, this lost three forward hits, gained three observed reverse hits and lost 973 noisy reverse hits. Allowing 4 m reached 1,782 areas covering 12,219,665 queries, at a cost of nine forward hits and 1,926 noisy hits, with three extra observed reverse hits. The 4 m policy exceeded the 0.25 percentage-point GPS loss allowance among the changed pilot cities. Both choices cleared the aggregate bounds in the full and additional cohorts.

Retain postcodes whenever they fit at the chosen precision. This preserved postcodes for 1,640 of the 1,747 qualifying areas with identical per-area hit counts. Only one area cleared 95% both ways under 10 m GPS noise.

The results by policy (`joint-fits/tables.md`) include alternatives that keep postcodes. The reader also decoded all 243 new files, rejected checksum failures and checked 9,720 points in each of the three modes. These counts concern independently usable whole areas, so they exclude neighborhoods read on demand.

### Keeping more complete cities at 2 m

The GCF3 encoder (`area-fitter/README.md`) cut the compact combined files from 107,659,625 to **95,667,641 bytes**. It kept every coordinate, label and source bit that its input still held. These compact inputs already omit postcodes. Use the larger original file if postcodes matter.

The encoder predicts letters, number sequences and coordinate offsets inside each file. It saves the original precision choices, so decoding never rounds a coordinate a second time. Each file starts with a fresh model. Pick the smaller serialized representation of the same table. The combined format won 999 times and retained the original file once. For map only, the new format won all 1,000 comparisons.

| 1,000 known areas | Total bytes | Median | p95 | Largest | Fits 32 KB | Fits and ≥95% both ways | Queries in those areas |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Compact combined | 95,667,641 | 30,746.5 | 338,822 | 6,807,850 | 514 | 495 | 3,350,404 |
| Compact map | 38,524,221 | 15,998 | 111,117 | 1,385,584 | 750 | 705 | 4,833,095 |
| Prefer both sources | 74,444,827 | 22,063 | 197,166 | 6,807,850 | 750 | 711 | 4,855,026 |

Prefer both sources selects the map alone when only that version fits. It uses the combined data everywhere else, including large cities where both exceed the limit. This choice uses the file sizes alone. It passed both accuracy targets under 32 KB in 48 pilot areas and 711 across the full panel. The latter account for just **19.66% of requests**. Paging matters for the other four fifths. Across every city the choice cost 818 forward hits and 2,569 reverse hits relative to always using both layers.

The checks (`area-fitter/checks.mjs`) compared the decoded tables for all 75,466,583 rows, including the underlying bytes of the coordinate arrays. All 12,000 intentional file corruptions were rejected. Identical decoded input allows reuse of the original search and accuracy results. This test adds evidence on size and fidelity. Source overlap stays the same. See the files and scores for each area (`area-fitter/full.csv`).

Across all 3,522 eligible areas (`area-fitter/combined.csv`), 1,872 complete combined files and 2,633 map-only files fit and reached 95% in both directions. Choosing the combined file whenever it fits raised that to 2,651, up 84 from the earlier size-based rule. The 2,651 areas account for 18,550,487 of 63,933,438 requests. Only 16 fitted areas also met the 95% test with 10 m of noise. In the full set, the size-based rule uses 839 map-only files and takes 181,496,271 bytes. Compared with the previous mixed rule, the changed source choices added 757 forward hits and lost 469 observed and 544 noisy reverse hits.

Verification (`area-fitter/README.md`) covered 7,044 layer files and 206,089,133 records. All 42,264 damaged copies were rejected. On the 315 files that newly fit the limit, both readers agreed on 3,780 queries per mode. Opening a compressed file already in memory took a median 341 ms versus 62 ms previously on a shared M3 Max. Once open, median forward lookup took 3.51 µs versus 3.47 µs and reverse took 2.32 µs with either format.

### Compressing an entire area to 32 KB

The direct geometry encoder (`native-geometry/README.md`) predicts street positions as it reads them, then records small corrections. It keeps every stored point within 2 m of the original coordinate. Only complete files previously between 32,001 and 48,000 bytes were candidates. Files already small enough stayed unchanged. This is a different target from reading 32 KB of a larger file.

The table counts areas where the **whole file fits** and at least 95% of addresses work in both directions. Deltas count changed hits against the previous compression, including areas whose files still exceed the budget.

| Source | Areas | Previous | Direct geometry | Cases in qualifying areas | Forward change | Reverse change | 10 m change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Combined | 1,000 | 495 | 521 | 3,698,125 | −11 | +2 | −226 |
| Map only | 1,000 | 705 | 717 | 4,998,538 | +3 | 0 | −16 |
| Prefer combined when possible | 1,000 | 711 | 723 | 5,020,469 | +299 | −735 | −1,325 |
| Combined | 3,522 | 1,872 | 1,945 | 14,077,400 | −6 | −1 | −302 |
| Map only | 3,522 | 2,633 | 2,659 | 18,939,132 | +4 | −2 | +30 |

The mixed choice stopped at 1,000 (`native-geometry/full.json`). It gained only 12 qualifying areas against a minimum of 15. Changing sources also cost 0.121 percentage points of observed reverse accuracy among affected queries and 0.293 points by affected area. Both exceed the 0.1 point limit. The two fixed sources (`native-geometry/fixed.json`) passed independently and continued across all 3,522 areas. The combined files total 245,456,784 bytes, the map-only files 103,799,706. The map-only improvement under 10 m noise amounts to 30 hits in 63,933,438. It offers no meaningful fix for GPS errors.

Across 789 candidate files, 18,658,404 rows passed verification, maximum position error was 1.991 m and the reader rejected 4,734 damaged inputs. Median decode time was 264 ms versus 278 ms on the shared host.

## Expansion beyond the first 1,000

The extension used the frozen settings for the other 2,522 eligible areas, then the 3,922 areas below the eligibility thresholds. All 7,569 roster IDs are accounted for, including the separate 125 development areas. The [clipper](sources/clip.py) assigns each input row to at most one area across the entire roster. Distinct OSM objects can still describe one physical house.

| Combined 2 m | Other eligible areas | Below the thresholds |
| --- | ---: | ---: |
| Tested / roster | 2,522 / 2,522 | 3,407 / 3,922 |
| Complete / all OSM rows | 39,235,198 / 40,440,961 | 2,852,142 / 3,971,657 |
| Forward hits | 38,700,327 | 2,783,535 |
| Reverse hits | 38,712,350 | 2,804,829 |
| Forward pooled / mean | 98.64% / 98.63% | 97.59% / 96.74% |
| Reverse pooled / mean | 98.67% / 99.08% | 98.34% / 97.67% |
| Forward ≥95%, size ≤1 MB | 2,370 | 2,965 |
| Median / maximum bytes | 31,899.5 / 4,030,032 | 26,052 / 834,868 |

The three counts below are whole areas within 32,000 bytes, then those also clearing 95% forward, then those clearing 95% both ways. The counts use only areas with test labels. Including the 515 without a usable query raises the number of small files in the last column to 2,363, 3,892 and 3,912 respectively. Those extra files have no accuracy score.

| Files | Other eligible areas | Below the thresholds |
| --- | ---: | ---: |
| Combined 2 m | 1,264 / 1,207 / 1,195 | 1,986 / 1,773 / 1,771 |
| Compact map 2 m | 1,987 / 1,883 / 1,861 | 3,377 / 2,926 / 2,922 |
| Compact map 99 m | 2,346 / 2,188 / 0 | 3,397 / 2,935 / 620 |

The 99 m files preserve forward lookup but lose most reverse precision. In the additional eligible areas they got 38,603,299 forward hits (98.39% pooled, 98.36% mean) and 3,913,545 reverse (9.97%, 13.91%). Below the thresholds the counts were 2,773,621 (97.25%, 96.57%) and 437,466 (15.34%, 61.55%). The 620 small files passing both tests contained only 2,798 cases.

The compact map had 129 empty files in the sparse group. Of those, 124 also had no questions. The other five contributed seven misses. One combined file was empty, in an untestable area. Of the sparse areas with results, 852 had fewer than ten cases. Tokyo's polygon had only 100 usable rows, with 46 correct each way. Tiny files can indicate missing coverage.

There are failures in dense areas too. Montevideo got 187,076 of 255,744 forward queries correct. In Leskovac, 14,516 losses were inevitable from repeated street-number queries, with 30,989 correct out of 45,521. São Paulo got 143,038 of 143,723 right but required 7,623,375 bytes. See `reports/full.csv`, `additional.csv` and `sparse.csv` for every area. The `pass` column marks the original 1 MB forward test. Divide `forwardRight` and `reverseRight` by `n` to check both directions.

## Reading a large city in 32 KB at a time

When the city is already selected, a caller can recover a house without downloading the whole file. **926 of 1,000 areas** reached 95% both ways with a maximum cold read of 31,990 bytes. Those 926 hold 18,587,755 of 24,698,240 cases. The test doesn't charge for choosing a city. The separate municipal and global readers address that step.

| Combined model | Pilot, 100 | Next 900 | All 1,000 |
| --- | ---: | ---: | ---: |
| Cases | 7,478,284 | 17,219,956 | 24,698,240 |
| Forward hits | 7,274,277 | 16,888,036 | 24,162,313 |
| Forward pooled / mean | 97.27% / 98.22% | 98.07% / 98.65% | 97.83% / 98.61% |
| Reverse hits | 7,199,233 | 16,697,925 | 23,897,158 |
| Reverse pooled / mean | 96.27% / 98.37% | 96.97% / 99.24% | 96.76% / 99.15% |
| Reverse with 10 m noise, pooled / mean | 46.48% / 57.55% | 49.05% / 59.94% | 48.27% / 59.70% |
| Maximum bytes read | 31,791 | 31,990 | 31,990 |

The builder (`pages/build.mjs`) left 440 complete files intact. The other 560 areas contain 21,911,366 queries, so paging covered most of the workload. The files contain the same labels and postcodes as the original inputs. The maximum measured position error was below 1.991 m. Of 51,846,779 source records, splitting at real coordinate gaps required 7,766,286 border copies. Each of the 5,212 cuts retained a 103 m border. The result had 5,772 pages plus the 440 intact files. The 1,000 files total 150,838,223 bytes, up from 114,036,141. São Paulo alone used 12,041,557 bytes.

The reader (`pages/reader.mjs`) follows a spatial tree for GPS, or uses a directory of changes in page number along a street. Hashes select a page. Stored street and number strings still have to agree after normalization. When a street and number are ambiguous, flags preserve the original choice across page boundaries. A file with one page retains the original broader matcher. Compared with the complete 2 m files, the result lost 244 forward hits and 11 observed reverse hits across the full panel. It abstained **128,290** times forward, up from 836, because a split file skips nearby-number suggestions. Literal forward pairs rose from 24,022,309 to 24,022,313. Reverse had 129 empty responses and 23,873,670 literal hits.

Median forward reads were 22,190 bytes, with 30,014 at p95 and at most 17 ranges. Reverse used 22,009 and 29,860 bytes respectively and up to 13 ranges. The runner (`pages/run.mjs`) charged every range even when reusing decoded pages to save CPU. It also checked 7,563 physical cold reads per direction and noise setting against the batched results. These are application data bytes. They exclude HTTP framing and disk block alignment.

Try `mise exec -- node datasets/streets/scratch/pages/lookup.mjs datasets/streets/scratch/pages/pilot/2761369.gcp Stephansplatz 3` for Vienna. Replace the last two arguments with `--at=16.37314,48.2085 --sigma=10` for a noisy fix. The command reads only the requested ranges from disk.

Adding the remaining 2,522 eligible areas (`pages/additional.csv`) gave 38,699,370 forward and 38,712,365 reverse matches on 39,235,198 cases. Over all 3,522 (`pages/eligible.csv`), the pooled scores were **62,861,683 / 63,933,438 forward (98.32%) and 62,609,523 reverse (97.93%)**. The equal-area means were 98.62% and 99.10%. Both passed 95% in 3,270 areas containing 54,273,783 cases. With 10 m of noise, 34,374,819 houses matched (53.77%). The 371,555,213 bytes of backing files, up from 290,610,971, include 16,895,527 extra point copies along the cuts. The 31,990-byte maximum still held.

The final 3,922 areas below the selection thresholds (`pages/sparse.csv`) added 2,852,142 complete queries, with 515 areas supplying none. In this group, 2,783,501 matched forward and 2,804,825 matched in reverse. The full inventory (`pages/all.csv`) covers 7,444 files, 585,533,144 bytes and 6,929 areas with test cases. Of those, 6,224 reached 95% both ways. For 66,785,580 total cases, the scores were 65,645,184 forward (98.29%), 65,414,348 reverse (97.95%) and 36,082,765 reverse after adding noise (54.03%). The corresponding means across areas were 97.69%, 98.40% and 73.92%. The largest read took 31,999 bytes. These data cover the source-defined roster, with the city chosen in advance.

## Choosing the area automatically

The regional reader (`regions/README.md`) takes a street, number and town in one string, or coordinates with no town. The directory searches all 7,569 source areas, including development areas. The evaluation omits all 125 development areas. An ambiguous name uses street evidence and then population. A GPS request descends a spatial tree. The reader gets one choice of area, including at a boundary.

The complete offline file (`regions/world.gcm`) is **612,963,674 bytes**. It contains 3,843 intact areas, 3,726 paged areas and a 5,603,871-byte directory. The route audit (`regions/route-proof.json`) verified 227,894,273 point owners, 159,043,425 street-number keys within the paged areas and a maximum stored error of 1.991 m. Border copies bring stored rows to 252,647,524. Space for the top-level directory comes out of each 32,000-byte request.

| First result | 100 areas | 1,000 areas | Equal-area mean at 1,000 | Median / max bytes at 1,000 |
| --- | ---: | ---: | ---: | ---: |
| Free text | 97.07% | 24,120,396 / 24,698,240 (97.66%) | 98.28% | 22,031 / 31,834 |
| Separate fields | 97.26% | 24,151,203 / 24,698,240 (97.79%) | 98.53% | 22,047 / 31,834 |
| GPS | 96.27% | 23,897,159 / 24,698,240 (96.76%) | 99.15% | 21,865 / 31,839 |
| GPS with 10 m noise | 46.47% | 11,918,338 / 24,698,240 (48.26%) | 59.66% | 21,865 / 31,839 |

Free text and GPS both cleared 95% in 906 of the 1,000 areas (`regions/replay/full.csv`), representing 18,262,330 cases. Sending the fields separately raised that to 920. Of the free-text inputs, 98,600 yielded no area and 11,562 selected a different one. Empty results stayed in every denominator.

The paired analysis (`regions/replay/full-delta.json`) counted 20,942,918 distinct street-number pairs across the areas after parsing. Giving each pair equal weight yielded 98.52% forward and 96.49% reverse. Giving the 21,776,970 distinct coordinates equal weight yielded 97.44% and 98.49%. The raw roster had 20 more pairs across 13 areas before parsing. The main denominator includes every complete row. Only 6,555 lacked a matching OSM object ID in the earlier map. Of these, 4,510 matched text and 3,966 matched GPS.

An earlier build (`municipal/README.md`) failed to pass the area's latitude into the routine that combines nearby observations. The resulting distance calculation never merged duplicates. The corrected build saved 178,736,939 bytes, but on 1,000 areas it lost 16,118 free-text hits, 76 exact GPS hits and 442,147 noisy GPS hits. Counting copies changes which address receives the most weight. The older file is retained as a control.

Across all 6,929 areas with test cases (`regions/replay/all.json`), automatic selection met both 95% targets in 5,665 areas using free text, covering 55,927,049 requests. With separate fields it passed in 6,123 areas. The largest read took 31,863 bytes, including directory access. A typical free-text lookup needed 21,541 bytes and a typical GPS lookup needed 21,409. Among the 3,522 areas meeting both source minimums, 3,186 passed with free text.

Automatic selection cost 160,574 forward hits and just 16 reverse hits relative to preselecting the area. Turin alone lost 21,253 forward hits. Across the 35 areas with different street-number counts after parsing, the raw roster had 78 more keys. We retained all 66,785,580 complete rows. The paired totals (`regions/replay/all-delta.json`) show how much these results depend on map overlap. Only 31,915 rows lacked the original OSM ID in the earlier map. The regional reader matched 22,401 from text (70.19%) and 20,896 from GPS (65.47%) on those rows.

**One input needed a scoring correction.** In Sun Prairie, one street name became empty after trimming. Both regional replays stopped at that row. The amendment (`cold-panel/amend.py`) verifies the prior 1,672 receipts, original code and amended harness separately for each build. The unchanged reader rejected the structured input before reading a byte. Both runs count it as a miss. No field was repaired, no row was dropped, and the free-text and GPS paths were unaffected.

## Try the results offline

Start with Reader (`reader/Reader.html`). It opens from disk, includes one Vienna map, and can reverse the coordinates of the selected result. Orange points show the selected street on the page just read. The atlas (`reports/atlas.html`) lists complete files, smaller neighborhood downloads and the two paged readers. In **Whole areas**, pick **Compact · prefer both sources** for a 2 m file without postcodes. To choose areas automatically, open world.gcm (`regions/world.gcm`) in Reader and enter the town along with the street and number.

Reader uses a local worker and the same decoders as the command-line experiments. Its 1,220,781 bytes include the interface, a 628,853-byte example, and a 208,439-byte Brotli WebAssembly decoder. Neither the example nor the program counts toward a cold address read. A standalone whole-area file is read in full and can exceed 32,000 bytes. Selecting **Get .gcm** copies the entire regional file. Its per-query limit applies after that file is available for random access.

Browser checks (`reader/checks.mjs`) ran with networking disabled. The browser and Node agreed on all 1,111 requests including 224 ordinary, 111 wider-spaced, 222 losslessly repacked, 271 paged and 283 automatically selected examples. The 554 paged or automatically routed calls read at most 30,719 bytes in this sample. These are reader compatibility tests, separate from the full accuracy replays. Instructions and formats (`reader/README.md`) cover local rebuilding.

## What a GPS coordinate can tell you

The [reverse lookup](reverse.mjs) gives more weight to mapped points than to register-only points. When the caller specifies GPS uncertainty, it pools evidence across points with the same normalized address. It sums street votes separately, so the most likely street can differ from the street of the best individual house.

These are two-way combined files at 2 m. Both algorithms use the same decoded points. A house hit requires the normalized street and number **and** a position within 100 m of the original point. A street hit checks the street alone. Counts include unanswered queries. The [noise test](bench.mjs) adds one deterministic draw of independent Gaussian jitter per axis and tells the matcher the standard deviation.

| Panel and input | Nearest house, pooled / mean | Ranked house, pooled / mean | Hits gained |
| --- | ---: | ---: | ---: |
| Pilot, observed | 94.80% / 96.65% | 96.27% / 98.37% | 110,085 |
| Pilot, 10 m | 42.05% / 48.95% | 46.48% / 57.55% | 330,857 |
| Full, observed | 93.32% / 96.54% | 96.76% / 99.15% | 848,968 |
| Full, 10 m | 43.37% / 51.59% | 48.27% / 59.70% | 1,209,977 |

At 10 m, the street vote improved on the nearest street from 21,358,409 to 22,658,157 hits out of 24,698,240. That's 86.48% to 91.74% pooled, 85.67% to 93.40% by area. Without added noise the same comparison was 98.11% to 99.90% pooled. Both methods returned nothing for 128 clean points and 131 noisy points.

**Nearest point in the register alone** is a separate baseline. It uses unrounded register coordinates and the same cases. Comparing this baseline with the combined file measures both the added map data and the ranking changes.

| Register baseline | House hits | Pooled / mean | Street hits | Pooled / mean | Empty |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pilot, observed | 4,948,843 | 66.18% / 61.74% | 6,575,190 | 87.92% / 78.08% | 20,139 |
| Pilot, 10 m | 2,496,664 | 33.39% / 35.55% | 6,058,335 | 81.01% / 73.13% | 20,186 |
| Full, observed | 17,821,704 | 72.16% / 66.34% | 21,808,244 | 88.30% / 80.20% | 73,657 |
| Full, 10 m | 9,074,402 | 36.74% / 40.08% | 20,014,374 | 81.04% / 75.47% | 73,979 |

The gain depends on the sources. On the compact map alone, both methods got 23,857,843 clean house hits. On the 6,555 unseen IDs in the combined files, the clean comparison was 3,487 to 3,970, but the noisy one was 2,070 to 2,079 **and the area mean fell** from 28.08% to 26.79%. The noisy win doesn't carry over to that subset.

Use `strong` cautiously. On clean points, 22,103,479 of 22,125,103 flagged answers were correct at 89.58% coverage. At 10 m, 2,312,534 of 2,331,933 were correct at just 9.44% coverage. On unseen IDs, that last rate was only 355 of 645. The flag can't detect that a house is missing from the map.

### Why a better ranker can't reach 95% with noisy coordinates

On the observed points, 141,967 requests lacked the required label and 101 had it only beyond 100 m. Another 615,277 errors are inevitable because different houses share the same coordinates. Even a perfect choice among the stored labels could score at most 23,940,895, leaving at most 43,726 more correct answers on these files.

With one noisy observation, even a complete map has a limit. Assuming uniform sampling of these rows within each known area and independent Gaussian error, [the bound](limits.mjs) puts expected house accuracy at **at most** 91.02% pooled at 2 m per axis, 75.63% at 5 m, and 57.41% at 10 m. By area the bounds are 95.94%, 83.78% and 66.34%. These are limits under the specified distribution. A fixed random draw, a photo with other metadata or a device with correlated errors can behave differently.

The calculation groups first occurrences of each label together, second occurrences together, and so on. Within a group it links each row to up to one earlier nearby row, giving a forest with 21,710,718 edges in total. For any observation, root each tree at the reported label if present. Every edge then has a distinct incorrect child. The smaller of the two endpoint likelihoods lower-bounds that child's error contribution. Integrating and summing those overlaps gives a lower bound on errors without double counting. The implementation uses a common narrower longitude scale, adjusts for latitude, and integrates the normal tail conservatively. Skipping distant edges can only loosen the bound.

### What if a phone gets several readings at the same spot?

Four independent readings raised the street result from 91.74% to 97.64%. A phone can carry the same position error through a series of photos, so I also tested shared errors (`repeat-fixes/README.md`). Each reading starts at 10 m uncertainty per axis. The caller knows which fixes are stationary, averages the coordinates and passes the uncertainty of that mean to the existing reader.

| Input | Pilot house, pooled / mean | Full house hits | Full house, pooled / mean | Full street, pooled / mean |
| --- | ---: | ---: | ---: | ---: |
| One fix | 46.48% / 57.55% | 11,921,445 | 48.27% / 59.70% | 91.74% / 93.40% |
| 4 independent | 69.96% / 79.11% | 17,483,051 | 70.79% / 80.94% | 97.64% / 98.03% |
| 16 independent | 85.70% / 91.29% | 21,113,530 | 85.49% / 92.46% | 99.34% / 99.37% |
| 64 independent | 92.93% / 96.40% | 22,933,683 | 92.86% / 97.29% | 99.77% / 99.77% |
| 64 with 5 m shared bias | 69.31% / 78.60% | 17,328,422 | 70.16% / 80.41% | 97.54% / 97.94% |
| 64 with that bias and 0.9 serial correlation | 61.09% / 71.43% | 15,408,121 | 62.39% / 73.47% | 95.98% / 96.75% |
| 256 independent | 94.84% / 97.69% | 23,525,863 | 95.25% / 98.63% | 99.85% / 99.84% |
| 1,024 independent | 95.31% / 97.99% | 23,692,695 | 95.93% / 98.95% | 99.87% / 99.86% |

Only the 1,024 independent readings cleared 95% for houses in both panels among the simulated noisy cases. Even then, just 3,922 of 6,555 houses with previously unseen IDs were correct. The single-fix and zero-error controls matched the original results for every city. This simulation assumes a stationary camera right at the mapped point. It doesn't measure real phone errors, movement or the distance to the object in a photo.

## When to show a street

A GPS fix can land on a different house across the road. Keep the original nearest result for the low-level lookup. For photos, score the street (`street-cal/photo.mjs`) against its neighbors and leave the label blank when evidence is weak. The **498-byte** scorer sees distances, source types and how many nearby labels agree. No coordinates, words, country codes or identifiers enter its 22 depth-three trees. A cold read including these weights costs at most 31,474 bytes. Code, decompression and working memory are separate.

The reference rule uses the nearest street within 100 m. For the new display policy, a score of 90 or more is “likely,” 66–89 is “possible,” and lower scores suppress the street. The test requires matching normalized street names and a point within 100 m of the actual location. Suppressed answers reduce coverage. The 10 m tests add independent Gaussian noise on each axis.

| Test | Street shown | Correct / shown | Correct when shown | Coverage |
| --- | --- | ---: | ---: | ---: |
| Ten days, observed | Likely | 44,349 / 44,790 | 99.02% | 27.01% |
| Ten days, observed | Either | 98,566 / 101,743 | 96.88% | 61.36% |
| Ten days, 10 m | Likely | 32,308 / 32,832 | 98.40% | 19.80% |
| Ten days, 10 m | Either | 75,744 / 78,875 | 96.03% | 47.57% |
| One per center, observed | Likely | 55,411 / 55,418 | 99.99% | 37.66% |
| One per center, observed | Either | 79,315 / 79,343 | 99.96% | 53.92% |
| One per center, 10 m | Likely | 44,451 / 44,637 | 99.58% | 30.33% |
| One per center, 10 m | Either | 63,587 / 64,096 | 99.21% | 43.56% |

**How much to trust these rates.** The ten days supplied the training data. Each prediction on those days came from a model that excluded the point's entire one-degree cell. Both fixes for the same address stayed together. The original 0.97 threshold showed 12,498 streets on the ten-day noisy test and 12,403 were right. It showed zero house labels, so we dropped the house scorer. We chose the later score thresholds after seeing aggregate results, then fixed them before testing the two Jan 1 windows.

Counting every blank as a miss, the 96.03% figure becomes 45.68% of all 165,821 inputs. Across the 1,977 city labels and 588 one-degree cells with answers, mean conditional precision was 92.19% and 89.36%. The likely-only results were 95.92% and 95.06%, with some answer in 1,384 city groups and 411 cells. Real photos can have different GPS noise and often come from roads, parks or moving vehicles.

### Should a model replace the nearest house?

No. In a separate 984-byte ranking test (`rank-tiny/README.md`), 44 trees compared each alternative with the nearest answer using the five original candidates. On the same ten-day spatial folds the model fixed 880 observed houses and broke 1,081. With 10 m noise it fixed 5,879 and broke 5,959. On the 147,159 geographic examples the observed result fell from 145,984 to 145,519. Under noise it fell from 109,606 to 105,769. The browser demo keeps the original order.

## Should two maps agreeing outweigh the nearest house?

Keep the nearest house. The paired-source experiment (`pair-noise/README.md`) gave a single vote to a map point and a register point for the same property. It tested 321,095 simulated GPS fixes with a 10 m standard deviation on each axis. All stayed within 30,976 bytes and six ranges.

| Sample | Requests | Nearest house correct | Paired correct | Gained / lost |
| --- | ---: | ---: | ---: | ---: |
| Geographic spread | 147,159 | 109,607 | 108,965 | 673 / 1,315 |
| Ten days of new mapping | 165,821 | 83,818 | 84,284 | 850 / 384 |
| Four subsequent hours | 8,115 | 5,617 | 5,621 | 6 / 2 |

The geographic sample lost 642 houses, 297 street matches and 575 literal street-number pairs. Keeping all coordinate digits in a separate 147,159-query control still lost 646 houses. In the ten-day sample, one city supplied 475 net gains. Excluding it flipped the 466-house improvement to a nine-house loss. The four-hour sample changed just 12 answers. Agreement can help at particular sites but gave no consistent reason to displace a closer point.

## A worldwide index without city boundaries

The global builder scans all 1,525 row groups of the Layercake address snapshot. It orders points geographically and indexes street and number references separately. No evaluation roster, city polygon or test query enters this build. A town name is one way to resolve ambiguity. A coordinate lookup can work without one.

| Serving data | Bytes | What the client gets |
| --- | ---: | --- |
| Map, original seven-decimal positions | 1,489,828,807 | Reference with full input precision |
| Map, adaptive positions | 1,202,430,737 | Most points move by at most a metre. Close neighbors and edges retain detail. |
| Same map with packed columns | 851,261,149 | The same decoded integers in a more compact representation |
| Towns | 9,977,559 | 237,941 GeoNames centers in 246 country codes |
| Core including towns | 861,238,708 | The primary public replay |
| 41 register files and catalog | 2,085,564,678 | Optional December 16 Overture layer |
| Core plus registers | 2,946,803,386 | Both layers for the later-address tests |

The December 8 map snapshot contained 187,342,218 records. The builder excluded 149 without geometry, replaced 3,167,369 node versions and added 3,567,234 current rows through December 20 UTC. Ways and relations retain their December 8 geometry and tags. Another 1,162,237 rows lacked a usable position or house number. That left **186,579,697** numbered map points. The index retained 9,214,763 place-name fallbacks. Without a street or place, 8,824,980 points support only reverse lookup. Another 1,610 postings have a street or number that folds to an empty string, leaving 177,753,107 searchable postings.

The register build read 475,287,173 rows. It removed 34,078,095 without a number or position and 28,665,311 duplicate records after ignoring units. Of 412,543,767 stored points, 405,553,312 have street postings. The two indexes together hold 599,123,464 points, including duplicates across sources. They can't tell apartments apart.

The independent [map audit](check-world.py) found a maximum reconstruction error of 0.975 m. On a sample of 4,699 retained points, all first choices matched the high-precision run and 4,670 were correct. The [register audit](check-registers.py) checked all 64 input shards. On sampled register records the correct record appeared among the candidates for 2,126 of 2,126 forward and 2,249 of 2,249 reverse probes. First-choice counts were 1,938 and 2,151. A separate replay checked all returned rows before and after repacking on 12,000 development texts and 5,818 coordinates.

The [regional tests](test-world.mjs) made local files for Oxford, Tbilisi, Nairobi and Lima. They held 9,463, 6,910, 281 and 2,255 points, respectively. A Melbourne disk kept 9,766 interior points and 1,137 border points in 31,987 bytes, with a usable radius of 1,408 m. These are retrieval checks on stored examples.

### How far the data reaches

| Distance from a GeoNames center | Map only | Map and any register |
| --- | ---: | ---: |
| 1 km | 133,901 | 151,382 |
| 5 km | 166,956 | 178,234 |
| 10 km | 186,017 | 194,512 |

The denominator is 237,941 centers. The [coverage scan](coverage.py) requires at least one nonempty street and number, excluding place fallbacks. A nearby address can be a placeholder, lie across a border or serve several nearby centers. None of those counts establish complete city coverage.

## A 32 KB neighborhood at every named center

The [catalog](catalog.mjs) tried each of the 237,941 GeoNames points in a fixed order. It built 178,212 usable files across 240 of 246 country and territory codes. A center qualifies with one numbered street address inside its usable radius. **74.90% is the fraction of centers with a file.** Many small places lack mapped addresses and many large cities need more than one disk.

| Centers attempted | Files built | ≥100 addresses | ≥1,000 addresses | Full 5 km | Median bytes | Maximum bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 76 | 56 | 44 | 61 | 5,208 | 31,998 |
| 1,000 | 769 | 588 | 468 | 659 | 5,749 | 32,000 |
| 237,941 | 178,212 | 136,535 | 110,109 | 150,314 | 6,061 | 32,000 |

A file stores the street, house number, available postcode, source flags, coordinates and a 103 m border around the usable disk. The fit tests encoded sizes, shrinking the radius in dense places. The smallest usable radius was 425 m and the 5th percentile was 2,834 m. Of the built files, 9,090 had one interior address and 35,132 contained at least 10,000. They occupy 1,948,193,712 bytes altogether. Neighboring disks can repeat the same address. The 825,159,604 interior and 42,675,215 border records count copies.

Every built file passed decoding, counts, center, interior lookup and size checks. In 130,938 files a border record also tested rejection of out-of-area requests. The [catalog audit](verify.mjs) re-read every SHA-256 digest. See `reports/downloads.csv` for all 237,941 decisions, including the 59,729 without a file. The six codes without a file were GS, IO, NR, TF, TK and WF.

The independent all-register scan found 22 more centers than the catalog. At 19, the only source within 5 km was another country's or territory's register. At three the nearest house was less than 40 cm inside the radius and rounding pushed it across the edge. A separate rebuild using the other register explicitly or finer precision recovered those 22 in 18,908 bytes total. The original catalog and scores stay fixed. The cross-border examples are marked separately in `download-check/supplement.json` because the closest address can belong to another country.

### Can one file selected by town or GPS answer a new query?

Usually the **street and number need to help select the file**. A disk around a town center can be miles from the address. The [single-file experiment](nearby.py) used a 1,894,981-byte directory of centers and radii. Forward also needed the 9,977,559-byte town dictionary. These shared costs sit outside the file budget. Every request could choose at most one file with no retry. The forward selector saw only the supplied city. The local search then saw the street and number. The reverse selector used the query coordinates.

| December 21–30, 165,821 requests each | Routed | Nonempty | House hits | All requests | Within routed | Full service on routed | Literal pair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Forward | 159,071 | 110,232 | 34,224 | 20.64% | 21.51% | 131,513 (82.68%) | 23,683 |
| Reverse | 85,943 | 81,387 | 66,933 | 40.36% | 77.88% | 68,459 (79.66%) | 40,734 |

The denominators include 6,750 unrouted forward and 79,878 unrouted reverse requests. Forward touched 3,574 different files and reverse touched 4,513. These are structured forward requests. The full service got ordinary free text. The two methods also differ in how they reconcile street spellings and duplicate houses.

## Keeping downloaded neighborhoods up to date

A user who already has a neighborhood can download just the changes. On the December 8–21 node update, this saved **82% of the data for changed files**. All 1,067 patches reconstructed an independent rebuild byte for byte. A stale base, truncation or corruption caused a rejection in every test.

| Sample | Files available / centers | Changed | Patch bytes | Full changed files |
| --- | ---: | ---: | ---: | ---: |
| First 100 near edits | 100 / 100 | 87 | 410,206 | 1,956,532 |
| Next 1,000 near edits | 1,000 / 1,000 | 864 | 3,271,738 | 18,477,008 |
| Separate random sample | 726 / 1,000 | 116 | 479,960 | 2,651,521 |

Among the 951 changes near edits, the median transfer was 2,591 bytes and p95 was 12,042. The largest was 24,559. All new files retained the 103 m border, although 104 radii shrank by up to 49 m to stay under 32,000 bytes. Polling headers, a 32-byte base digest and 10,317 bytes of additional client code are separate costs. The server needs to track supported versions and changed addresses.

Three control files changed without a nearby map edit because changing the global page boundaries changed which points were rounded. Checking both ends of moves, the border and these page boundaries (`patch-study/invalidation.json`) flagged 230 candidates in the random sample and caught every actual change. The replay (`patch-study/README.md`) uses the retained overlay with fixed registers. It measures transfer cost for two known versions, with no register update and no accuracy claim.

## How far 32,000 bytes goes on a cold lookup

For an unknown address I’d use **blocks selected by street and number or by coordinates**. The client gets a self-contained neighborhood and can search it again offline. A cold lookup pays for every byte it reads, including unsuccessful attempts and all directory ranges. Neither the region catalog nor a separate town dictionary has to be installed first. The limit applies to data reads per request. It excludes the client, network headers and the worldwide store.

The [builder](block-build.mjs) recursively splits dense cells. A block owns addresses inside the cell and stores a 100 m border for reverse lookups. All 599,123,464 source rows have an owner. Border copies raise storage to 736,627,425 records. The 720 latitude strips contain 346,209 blocks in **3,851,282,965 bytes**, including 10,839,072 bytes of spatial directories. The [audit](block-audit.mjs) walked the whole structure. Even the longest reverse path read at most 30,976 bytes in at most six ranges.

The original [forward directory](by-name.mjs) adds 375,129,756 bytes, bringing the store to 4,226,412,721. Of the owner rows, 69,011,326 had no usable city, 7,840,032 more had no usable street or place and one had no usable number. The [validator](check_routes.py) reconciled 522,272,105 eligible rows with 400,393,436 distinct hashed keys on 19,832,146 streets. A single key can refer to many homes. Among 2,689,303 keys spanning blocks, the index picks one block per key. Across all keys the chosen blocks retained 517,288,876 eligible source rows. The decoder checks the actual labels before returning a hit.

| Original cold lookup | Cases | Bytes, median / p95 / max | Range reads, median / p95 / max |
| --- | ---: | ---: | ---: |
| Public full addresses | 4,363 | 17,883 / 29,381 / 31,002 | 4 / 8 / 38 |
| Public coordinates | 6,000 | 17,930 / 29,439 / 30,971 | 4 / 5 / 6 |
| Later full addresses | 165,821 | 17,093 / 30,113 / 32,000 | 16 / 22 / 288 |
| Later coordinates | 165,821 | 16,593 / 29,693 / 30,974 | 4 / 5 / 6 |

**Reverse preserved the full service's ordered results.** All 6,000 public map-only results and 331,642 later comparisons against both the map and augmented service matched. This includes empty results. For public forward, the cold engine got 4,315 of 4,363 normalized house answers at rank one and 4,341 in five. It abstained on all 7,637 other requests, including every non-place. This reader expects a complete address with a comma before the city, or three fields. The larger service supports places, prefixes and typos.

### When spellings differ

On later addresses, 61,269 original queries produced no result. The directory found a street without the requested number 30,581 times, exhausted the byte budget 16,877 times and couldn't find the street 13,811 times. A separate trial folded English directions and road types and German `strasse` endings while **building** the directory. That means a stored abbreviation and an expanded query can address the same run of numbers. An optional second pass tries additional international street and town spellings. Neither changes a stored label.

| Original and follow-up runs on the same 165,821 inputs | Normalized house | Empty | Literal pair | Mean by city label | Median bytes | Max bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 102,724 | 61,269 | 28,143 | 52.51% | 17,093 | 32,000 |
| Original plus spelling alternatives | 113,660 | 50,272 | 28,485 | 54.09% | 17,710 | 32,000 |
| Fold at build time | 131,255 | 32,651 | 28,136 | 52.98% | 16,098 | 31,805 |
| Fold and try alternatives | 133,866 | 30,003 | 28,388 | 54.19% | 16,213 | 31,998 |

The combined spelling change got 31,145 more houses right and lost three previously correct answers. It added 127 wrong replies and fixed three earlier wrong replies. Denver accounts for 25,898 of the gains. The rebuilt directory is smaller at 370,408,380 bytes. The scan verified the same 522,272,105 eligible rows, with 394,560,829 distinct keys and 19,509,204 streets. All variants retained the original 4,315 public house hits. The newer spelling rule matters much more when the query and stored map use different naming conventions.

### Data bytes and HTTP requests

The local Pocket viewer can fetch ranges itself or send one request and receive only the chosen block and the indices of the selected addresses inside it. The one-request version sends the query to the server. The range version can keep the query text local, but a remote store can still observe which ranges the client reads.

A Chromium check compared 222 street and 230 coordinate lookups with the Node reader, including order, labels, selected bytes and rejections. One response including response headers peaked at 31,178 bytes forward and 31,173 bytes reverse. Individual ranges took up to 52 requests on this sample and one lookup reached 32,057 bytes including the response headers. The range count can be much higher on unfamiliar addresses. Neither measurement includes request headers, TLS, transport framing or the viewer. The 30,850-byte `Pocket.zip` separately packages the viewer and one small London block.

## When there is no regional file

The worldwide lookup (`cold-panel/README.md`) has no list of supported municipalities. For each of the 24,698,240 cases in the first 1,000 areas, the reader gets text containing a street, house number and municipality, or a coordinate alone. The choice of route matters, even with similar byte limits. This table applies the city test's street-and-number requirement to GPS.

| Route | Text | GPS | GPS with 10 m noise | Areas at ≥95% both ways |
| --- | ---: | ---: | ---: | ---: |
| Preselected city | 97.83% | 96.76% | 48.27% | 926 |
| Automatic municipal selection | 97.66% | 96.76% | 48.26% | 906 |
| Worldwide blocks | 86.35% | 90.96% | 43.91% | 584 |
| Worldwide with the updated GPS map | 86.35% | 94.55% | 44.42% | 626 |

The world text run (`cold-panel/forward/full.json`) found 21,327,899 first results, averaging 88.22% across areas. Its full backing data took 4,373,494,366 bytes. The original GPS run (`cold-panel/reverse/full.json`) found 22,465,154 and the updated reader (`cold-panel/aligned/full.json`) found 23,352,796. Their equal-area means were 95.08% and 97.98%. Updating the map helped accuracy, but even 94.55% missed the pooled target. Both GPS readers stayed within 30,976 bytes per request. The updated reverse data takes 3,810,886,636 bytes. Those sizes are for the respective standalone readers. They share data.

The expanded replay (`cold-panel/paired/all.json`) covers 66,785,580 mapped addresses and the corrected regional reader (`regions/replay/all.csv`) on the same cases. The worldwide reader only receives an address string or a coordinate. It never gets a preselected file. All three worldwide paths stayed within the read budget, reaching exactly 32,000 bytes for text and at most 30,976 bytes for either GPS index.

| Same 6,929 areas | Text | Recorded GPS | GPS with 10 m noise | Both ≥95% without noise |
| --- | ---: | ---: | ---: | ---: |
| City already selected | 65,645,184 (98.29%) | 65,414,348 (97.95%) | 36,082,765 (54.03%) | 6,224 |
| Automatic regional reader | 65,484,610 (98.05%) | 65,414,332 (97.95%) | 36,066,766 (54.00%) | 5,665 |
| Worldwide blocks | 59,667,973 (89.34%) | 63,009,312 (94.35%) | 33,570,785 (50.27%) | 4,194 |
| Worldwide with updated GPS data | 59,667,973 (89.34%) | 64,760,599 (96.97%) | 33,796,401 (50.60%) | 4,360 |

Updating GPS recovered 1,751,287 first results across the widest test. That pushed pooled accuracy above 95% for the wider group. The original 1,000-area group still missed that target, and the worldwide text reader missed it in both groups. Giving each area one vote in the wider group gives 86.65% for text and 98.72% for the updated GPS map. With simulated noise, only 187 areas passed in both directions with that combination. An area with one test address counts just as much as an area with thousands in this mean.

## One file for offline street lookup

The world map (`planet-file/earth.gcg`) fits in **1,995,169,457 bytes**. The standalone Node reader (`planet-file/earth.mjs`) adds 46,149 bytes. It needs no package install, route cache, network or preselected region. It takes an address containing a street, number and city, or a longitude and latitude. This version searches stored OSM addresses. Use the town models for suggestions and place names.

```sh
z=datasets/streets/scratch/planet-file
node "$z/earth.mjs" "10 Downnig Street, London"
node "$z/earth.mjs" --at=-0.1276938,51.5034937
```

An independent read audit (`planet-file/README.md`) checked all 12,713,984 position pairs, including 2,254 long groups, and all 732 other sections. Compression removed 38,057,832 bytes from the unpacked version. Across 1,011,399 requests (`planet-file/summary.json`) in 19 streams, the bundled and unpacked readers agreed on every ordered answer. The executable paid for its file header, offsets, overflow entries and every data read. The maximum was 32,000 bytes. The tests counted actual positional reads through Node, with access limited to the reader, map and test harness.

Each row below uses the normalized house number at rank one within 100 m. The sampling frames overlap. The public set, the geographic sample and the later additions answer different questions.

| Input | Hits / queries | Rate | Median read | p95 read |
| --- | ---: | ---: | ---: | ---: |
| Public full addresses | 4,305 / 4,363 | 98.67% | 10,128 B | 23,296 B |
| Public GPS | 5,985 / 6,000 | 99.75% | 9,906 B | 23,729 B |
| One mapped address per represented center | 144,718 / 147,159 | 98.34% | 4,155 B | 17,406 B |
| One spelling edit | 143,493 / 146,810 | 97.74% | 4,936 B | 18,200 B |
| Recorded coordinates | 146,896 / 147,159 | 99.82% | 3,888 B | 17,186 B |
| GPS with 10 m noise per axis | 119,139 / 147,159 | 80.96% | 3,888 B | 17,190 B |
| Ten days of later additions, text | 13,763 / 165,821 | 8.30% | 935 B | 5,838 B |
| Same later additions, GPS | 14,483 / 165,821 | 8.73% | 4,028 B | 13,498 B |

This OSM map overlaps the geographic sample. When the original city differed and we used the nearby center name instead, only 2,040 of 45,240 matched. The spelling reader returned something for 95 of 6,000 contradictory requests. Each query can also make many separate reads. One conflict test needed 3,557. Use a local file for this build. A 32 KB byte limit alone doesn't make a remote query fast.

The two-way municipal test counts every address in the selected area and checks the street on reverse. Those differences in scoring and density explain why its noisy house results cannot be compared directly to these.

## A worldwide test with one address per center

The 32 KB reader recovered **144,425 of 147,159 full addresses** (98.14%) and **145,984 houses from coordinates** (99.20%) with the original street spelling rules plus a directory for missing city names. This measures a wide range of locations already well represented in the map. It gives one address in a small locality the same weight as one address in a capital.

The source scan used every December 8 Layercake row. Of 187,342,218 rows, 168,152,872 had a valid position, street and number. Assign each of those within 5 km to its nearest GeoNames center, breaking 47,392 ties by lower ID. This assigned 143,988,869 rows. Take one uniformly sampled row per nonempty group using PCG64 seed `20270101`. A second scan verified selection. Of 237,941 centers, **90,782 had no such sample**. The 147,159 sampled centers spanned 240 country codes. The first 100 centers supplied 61 addresses, all recovered forward. At 1,000 centers, 628 of 639 were correct. Empty groups stay in the coverage count.

Forward uses a street, number and city as text. Of 93,998 addresses with city tags, 48,758 agreed with the center name and 45,240 differed after case folding and trimming. The other 53,161 used the selected center's name. This supplies a useful locality hint on those cases. A secondary run replaces the conflicting city tags with the center's name, without counting these variants twice. Reverse gets coordinates alone.

| 147,159 primary queries | Correct house | Both normalized labels¹ | Literal street and number | Empty |
| --- | ---: | ---: | ---: | ---: |
| Full service with registers, forward | 143,812 | 143,911 | 137,316 | 1,067 |
| Original cold reader | 105,535 | 105,668 | 99,067 | 39,786 |
| Revised spelling | 105,968 | 105,764 | 99,060 | 39,287 |
| Original plus missing cities | 144,425 | 144,558 | 137,952 | 549 |
| Revised plus missing cities | 144,326 | 144,122 | 137,413 | 587 |
| Full or cold, reverse | 145,984 | 144,869 | 143,014 | 13 |

¹ The three success columns are **separate** tests within 100 m. The first uses the rival number normalizer. The second requires both [street and number keys](names.mjs) under the same input country for each engine. It handles different house suffixes, so it can exceed the first. The country is available only to the judge. All six runs had zero request errors. The reverse block results matched the full lists in order.

The missing-city directory covers records without a usable locality, selected near a town that matches the input. The search radius varies from 5 to 45 km. This costs another 147,081,645 bytes on disk, making 4,373,494,366 bytes with the original index. It recovered 38,890 additional correct answers, of which 38,881 came from the untagged group. It also introduced 347 wrong answers. Cold data reads were 14,118 bytes at the median, 29,055 at p95 and 32,000 at most. Some calls needed **1,342 ranges**. Batch those reads near the data if the client is on a network.

For a different distribution, the ten-day sample below, the original spelling plus this directory found only 103,014 houses. Revised spelling plus the directory found 134,090. The full service found 134,366. The choice of spelling rules matters much more on the later sample.

### When the user enters a neighboring town

On the 45,240 alternative city labels the original and revised missing-city approaches found only 2,734 and 2,813 houses. A record with a city name never entered the missing-city directory. The full service recognized 42,684. A further locality and district index links streets with other names the area may go by. It added 784,922,964 bytes, bringing the revised store to 5,153,695,954.

Accepting the first nearby-town match after a miss recovered 41,360 of the alternate labels. It also improved the later sample to 136,129 of 165,821. The risk is that the user really did mean the town they typed. The independent stress set paired known houses with numbers present in a different town, above the highest numeric component for the requested street inside the target polygon and a buffer of at least 150 m. The builder checked both source indexes, selecting 6,000 pairs across 2,696 towns in 18 countries. A missing number in the indexes doesn't prove an address can't exist.

| Route | Literal hits on 6,000 controls | Any reply on 6,000 conflicts |
| --- | ---: | ---: |
| Direct with revised spelling | 5,819 | 2 |
| Original plus missing cities | 5,886 | 29 |
| Revised plus missing cities | 5,824 | 29 |
| Revised plus both locality indexes | 5,922 | 318 |
| Same, guarding the requested town | 5,920 | 39 |
| Full installed service | 5,914 | 378 |

I’d show **a suggestion** when the locality changes. Withhold that suggestion when the direct route already loaded a neighborhood for the requested locality or exhausted its allowance. This rule kept 5,882 pairs correct on both sides. It still charges for all reads. It retained 39,865 alternate-label hits, 144,329 primary hits and 134,761 later hits. Of the 723 extra later answers over revised spelling plus missing cities, 671 were correct. The stress set deliberately has 50% conflicts, so its error rate doesn't estimate production traffic.

### Simulated photo coordinates on those same blocks

| 10 m per axis | Cases | House, nearest → local vote | Street, nearest → local vote | Literal pair, nearest → local vote |
| --- | ---: | ---: | ---: | ---: |
| One per center | 147,159 | 109,606 → 109,630 | 134,083 → 134,218 | 101,282 → 100,873 |
| Ten days of newer addresses | 165,821 | 83,818 → 83,166 | 135,227 → 135,188 | 14,537 → 14,299 |

Keep nearest as the default reverse result on these blocks. The vote gained 24 houses on the first sample but lost 652 on the second. These results concern the worldwide multi-source blocks. The complete city file's weighting rule and evaluation population are different.

The local study in `datasets/streets/scratch` retains `breadth/design.json` (SHA-256 `c8762111051b464acad00f1bdc4311614eff559ca11b7b4de01db120b692fb7a`), all three slices and their checks, `spatial-trial`, `mixed-trial`, `city-conflicts`, `pair-study` and the photo reports. The conflict rule was recorded before scoring the conflicts and full transfer trials, after the first 639-address sample.

### What went over the wire

The single-request trial (`pocket/transfer.mjs`) sent **705,430 real loopback HTTP/1.1 requests** with no client data cache. It used the guarded locality lookup on the forward side and the original register-augmented blocks for GPS. It decoded the returned block, reconstructed every result and checked all fields and their order. Peak reads were 32,000 bytes from storage, 31,251 bytes in a server response and 31,418 bytes in an entire request and response. These maxima needn't occur on the same examples. Neither side exceeded 32 KB in this trial, including HTTP headers. The client, TLS, cookies from other applications, transport framing and connection setup aren't counted.

| Requests | Count | Nonempty | Median round trip, bytes | p95 | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| Public, all forward categories | 12,000 | 4,363 | 367 | 27,066 | 31,392 |
| Public reverse | 6,000 | 6,000 | 18,332 | 29,843 | 31,386 |
| Geographic pilot forward | 79 | 78 | 13,683 | 30,414 | 31,285 |
| Geographic pilot reverse | 61 | 61 | 13,972 | 28,470 | 31,274 |
| Geographic expansion forward | 750 | 735 | 13,627 | 28,652 | 31,416 |
| Geographic expansion reverse | 578 | 578 | 13,836 | 28,703 | 31,381 |
| Remaining centers forward | 191,570 | 186,852 | 13,749 | 29,113 | 31,418 |
| Remaining centers reverse | 146,520 | 146,507 | 14,306 | 29,235 | 31,387 |
| Later addresses forward | 165,821 | 136,807 | 15,356 | 29,955 | 31,418 |
| Later addresses reverse | 165,821 | 159,553 | 16,997 | 30,097 | 31,381 |
| Four-hour holdout forward | 8,115 | 7,679 | 13,536 | 19,379 | 31,366 |
| Four-hour holdout reverse | 8,115 | 8,102 | 13,529 | 21,545 | 31,335 |

The 367-byte public median includes 7,637 empty forward responses. This endpoint serves full addresses only. A missing lookup can still cost many tiny reads. At worst the guarded engine needed 1,562 of them behind one request. Its combined worldwide directories and block store take 5,153,695,954 bytes. Sending just the selected block makes that storage cost a server or installation expense.

### Reverse geocode a photo album

In those ten batches, 7,150,989,495 out of 10,102,210,962 payload bytes (70.79%) repeated an earlier block in the same batch. A client with the GPS coordinates can act on that without predicting any label. Group photos by the quadtree path (`photos/group.mjs`), keep one decoded neighborhood, ask it about each location and put the results back in input order. Neither the sort key nor the cache needs a city hint.

| Batch | Fixes | Cold bytes | Grouped bytes | Saved |
| --- | ---: | ---: | ---: | ---: |
| Geographic pilot | 61 | 814,522 | 814,522 | 0% |
| Geographic expansion | 578 | 7,829,086 | 7,801,531 | 0.35% |
| Remaining centers | 146,520 | 2,061,581,361 | 1,292,273,617 | 37.32% |
| Public | 6,000 | 107,986,054 | 92,652,481 | 14.20% |
| Later addresses | 165,821 | 2,863,671,523 | 108,577,040 | 96.21% |
| Four-hour holdout | 8,115 | 116,143,444 | 1,293,180 | 98.89% |

Across all **327,095** GPS lookups the grouped reader requested 1,503,412,371 bytes in 340,326 reads, down from 5,158,025,990 in 1,146,074. The six batches loaded 106,181 blocks and reused one for 220,487 more requests. Another 427 had no block and still paid for directory reads. All five returned positions, or however many were available, matched the original in order for every request. These totals include directory reads and exclude the optional confidence model. The input and reordering arrays grow with the batch. The 32 KB cap applies to encoded reads per fix.

Photo locations (`photos/Photos.html`) packages the single-file reader, a London block, street scoring and multi-photo export in a 31,923-byte ZIP. It reads GPS metadata from JPEGs on device. The offline Chromium checks used six screen sizes, verified the regional and global lookups and reloaded a seven-photo album in a different data source. The app exported results and errors in the original order with zero network requests. The large batch tests used coordinates, so they don't measure JPEG decoding time.

## How it compared on Capillary's queries

The worldwide core ranked first on the two address metrics for this replay. It found 37 more full addresses and 12 more reverse house numbers at rank one than Capillary. The reverse margin is sensitive to map dates. Treat this as a result on one public, synthetic workload. It doesn't establish a general ranking of geocoders.

I used the [December 31 report](https://github.com/IchoTolotos/capillary/blob/465404fc5d2526605c274a747388d5d0e9b80d72/bench/world-20261231/REPORT.md), the [December 30 methodology](https://github.com/IchoTolotos/capillary/blob/465404fc5d2526605c274a747388d5d0e9b80d72/bench/world-20261230/METHODOLOGY.md) and their archived raw responses. The [scorer](rivals.py) rejoined all engines by the original request index, excluded only the 200 reverse warmups per published run, and reproduced the reported aggregates. The December 31 release describes the reused client and pools. Its manifest doesn't independently establish the exact text on each wire request. The pinned earlier client, request IDs, pool checksums and measured rows supply the comparison.

Geocodelm saw only the query string or the coordinates the original client sends, rounded to seven decimals, plus an opaque ID used for joining. It received no query category, gold city, country or reference answer. Every returned number comes from a stored row. The primary build used the OSM layer and town dictionary. Registers were off. The test is OSM against OSM and GeoNames against GeoNames. It measures retrieval in a known distribution. The benchmark format informed the implementation. A separate development set matched the forward categories, excluded overlapping text, labels and near-duplicates, and never supplied index entries.

The cells below count **rank one / top five** hits. Distance must be within 100 m for numbered addresses, 5 km for town queries. House metrics also require number agreement. The benchmark's raw comparison trims and case-folds. Its normalized comparison also accepts specified East Asian suffixes, comma or semicolon tails and unit prefixes before a slash. Neither checks the spelling of a street. “All forward” keeps all 364 deliberate non-places in the denominator and awards no hit for an empty response.


| Test | Requests | Geocodelm | Capillary 0.14.0 | Tachyon 0.2.21 | Photon 1.3.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full address, normalized house | 4,363 | 4,329 / 4,358 | 4,292 / 4,323 | 3,978 / 4,047 | 4,249 / 4,318 |
| Reverse, normalized house | 6,000 | 5,985 / 5,997 | 5,973 / 5,987 | 5,764 / 5,948 | 5,926 / 5,987 |
| Address prefix, normalized house | 1,455 | 923 / 1,163 | 686 / 988 | 423 / 592 | 574 / 824 |
| Full address, raw house | 4,363 | 4,329 / 4,358 | 4,260 / 4,291 | 3,943 / 4,010 | 4,248 / 4,314 |
| Reverse, raw house | 6,000 | 5,964 / 5,995 | 5,918 / 5,932 | 5,696 / 5,893 | 5,886 / 5,933 |
| Address prefix, raw house | 1,455 | 923 / 1,163 | 678 / 977 | 423 / 591 | 574 / 822 |
| Full address, point | 4,363 | 4,329 / 4,358 | 4,298 / 4,330 | 4,033 / 4,114 | 4,278 / 4,335 |
| Reverse, point | 6,000 | 6,000 / 6,000 | 6,000 / 6,000 | 5,999 / 5,999 | 5,999 / 5,999 |
| Address prefix, point | 1,455 | 923 / 1,163 | 688 / 990 | 434 / 605 | 586 / 830 |
| Town | 2,908 | 2,797 / 2,895 | 2,278 / 2,548 | 2,250 / 2,552 | 2,050 / 2,492 |
| Town prefix | 1,455 | 918 / 1,256 | 354 / 726 | 342 / 618 | 308 / 546 |
| Typo | 1,455 | 1,361 / 1,444 | 949 / 1,126 | 924 / 1,145 | 546 / 773 |
| All forward | 12,000 | 10,328 / 11,116 | 8,567 / 9,720 | 7,983 / 9,034 | 7,768 / 8,976 |

All four engines rejected all 364 non-places. In table order, empty forward responses totaled 391, 372, 503 and 537. All four returned something on every reverse request. No measured calls failed, were dropped or had incomplete responses.

### Korean subset

These cases are already in the totals.

| Test | Requests | Geocodelm | Capillary 0.14.0 | Tachyon 0.2.21 | Photon 1.3.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full address, normalized house | 202 | 199 / 202 | 195 / 196 | 191 / 194 | 179 / 187 |
| Full address, raw house | 202 | 199 / 202 | 180 / 181 | 176 / 178 | 178 / 183 |
| Address prefix, normalized house | 28 | 19 / 21 | 18 / 21 | 13 / 19 | 9 / 15 |
| Address prefix, raw house | 28 | 19 / 21 | 16 / 18 | 13 / 18 | 9 / 13 |
| Reverse, normalized house | 280 | 272 / 277 | 270 / 276 | 264 / 276 | 259 / 278 |
| Reverse, raw house | 280 | 252 / 275 | 241 / 247 | 238 / 248 | 236 / 249 |
| Full address, point | 202 | 199 / 202 | 197 / 198 | 193 / 196 | 190 / 196 |
| Reverse, point | 280 | 280 / 280 | 280 / 280 | 280 / 280 | 280 / 280 |
| Address prefix, point | 28 | 19 / 21 | 19 / 22 | 15 / 21 | 11 / 17 |
| Town | 23 | 23 / 23 | 15 / 20 | 16 / 21 | 14 / 19 |
| Town prefix | 9 | 6 / 8 | 3 / 7 | 2 / 3 | 3 / 5 |
| Typo | 9 | 7 / 9 | 3 / 7 | 6 / 7 | 0 / 0 |
| All forward | 271 | 254 / 263 | 237 / 254 | 232 / 248 | 218 / 237 |

### Same-query wins and losses

The first number counts queries only Geocodelm got right. The second counts queries only that competitor got right. The other queries agreed on success or failure.

| Compared with | Full house at 1 | Reverse house at 1 | All forward at 1 | All forward at 5 |
| --- | ---: | ---: | ---: | ---: |
| Capillary 0.14.0 | 49 / 12 | 15 / 3 | 1,876 / 115 | 1,453 / 57 |
| Tachyon 0.2.21 | 363 / 12 | 225 / 4 | 2,431 / 86 | 2,110 / 28 |
| Photon 1.3.0 | 93 / 13 | 62 / 3 | 2,646 / 86 | 2,173 / 33 |

### How sensitive is the lead?

On the primary build, removing any one country or territory from the comparison preserved both leads over Capillary. Among the 82 reported country codes in forward address queries, Geocodelm won 21, tied 58 and lost three. For the 92 reported reverse codes, the counts were seven, 85 and zero. One reverse row lacked a code and remains in the overall score. Among codes with at least 20 cases, the average margins were 0.917 percentage points forward and 0.086 reverse. The test has little power to separate engines on reverse. Most countries tied.

The **map snapshot changes the ranking**. Here are separate runs on the identical text and coordinates with the same 9,977,559-byte town dictionary. The house columns show rank one / top five.

| Map source and lookup | Data bytes | Forward, 4,363 | Reverse, 6,000 | All forward, 12,000 |
| --- | ---: | ---: | ---: | ---: |
| Layercake Dec 8 | 859,105,539 | 4,316 / 4,345 | 5,964 / 5,976 | 10,311 / 11,099 |
| Layercake plus node updates through Dec 20 | 861,238,708 | 4,329 / 4,358 | 5,985 / 5,997 | 10,328 / 11,116 |
| Photon Dec 6, six decimals | 1,168,446,780 | 4,276 / 4,309 | 5,933 / 5,967 | 10,205 / 11,019 |
| Photon Dec 20, six decimals | 1,171,792,209 | 4,289 / 4,322 | 5,958 / 5,991 | 10,220 / 11,032 |
| Photon Dec 20, seven decimals | 1,170,439,598 | 4,289 / 4,322 | 5,971 / 5,991 | 10,220 / 11,032 |
| Seven decimals plus number lists | 1,170,439,598 | 4,321 / 4,354 | 5,971 / 5,991 | 10,252 / 11,064 |

The [GraphHopper Photon exports](https://download1.graphhopper.com/public/) here are input datasets. Photon 1.3.0 in the first comparison is a search engine. The December 20 dump is timestamped December 19 at 23:59:17 UTC. Its 273,101,121 numbered records include alternate labels and interpolations. We retained all of them including 466,831 without a street. That makes these data sizes different from the physical-address filter used for the small-area trial. The benchmark's December 21 reference can contain later edits.

On a separate source fidelity test, I compared all 361 pairs of projected batches. Keeping seven decimal places changed at least one coordinate component on 257,942,421 rows. No component changed by more than 0.0000005° and no other field or row order changed. This fixed 13 net top-one reverse answers. The seven-decimal run still trailed Capillary's published reverse result by two, with seven wins and nine losses on individual queries.

Some OSM addresses list more than one number. The export can split the list into individual rows. The [separate fallback](number-lists.mjs) answers only when the ordinary search found nothing and all requested numbers exist at the same stored point with the same street, city and postcode. It returns the individual numbers. This added 32 normalized forward hits, zero raw hits and zero false positives on deliberate non-places. Four full addresses and four reverse queries remained unanswered. The raw house totals at rank one were 4,289 and 5,915. This and the precision change were follow-up tests after seeing the first aggregate results.

## All four engines on the same address export

Geocodelm found 29 more houses than Capillary from full addresses. From coordinates, both missed 27. Capillary was one ahead on unnormalized reverse numbers. The shared-map run **doesn't establish a winner in both directions**, even though Geocodelm led the overall forward scores. All four returned zero false positives on the 364 non-places.

We built all four indexes locally from the December 20 GraphHopper dump. The experimental Geocodelm run keeps seven decimal places, handles number lists, and resolves a tie at identical coordinates in favor of a named street over a repeated locality. The tie rule added two reverse hits. These are follow-up results after seeing earlier aggregates. The town dictionary is still part of the model. The comparison controls the address input, not every field, feature or indexing decision.

| First / first five | Queries | Geocodelm | Capillary 0.14.0 | Tachyon 0.2.22 | Photon 1.3.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full address, normalized house | 4,363 | 4,321 / 4,354 | 4,292 / 4,323 | 4,262 / 4,291 | 4,247 / 4,318 |
| Reverse, normalized house | 6,000 | 5,973 / 5,991 | 5,973 / 5,987 | 5,931 / 5,984 | 5,927 / 5,986 |
| Address prefix, normalized house | 1,455 | 855 / 1,115 | 686 / 988 | 606 / 847 | 575 / 824 |
| Full address, raw house | 4,363 | 4,289 / 4,322 | 4,260 / 4,291 | 4,226 / 4,254 | 4,246 / 4,314 |
| Reverse, raw house | 6,000 | 5,917 / 5,936 | 5,918 / 5,932 | 5,876 / 5,928 | 5,887 / 5,932 |
| Address prefix, raw house | 1,455 | 855 / 1,115 | 678 / 977 | 604 / 844 | 575 / 822 |
| Full address, point | 4,363 | 4,321 / 4,354 | 4,298 / 4,330 | 4,272 / 4,303 | 4,276 / 4,335 |
| Reverse, point | 6,000 | 5,996 / 5,996 | 6,000 / 6,000 | 6,000 / 6,000 | 5,999 / 5,999 |
| Address prefix, point | 1,455 | 855 / 1,115 | 688 / 990 | 610 / 855 | 587 / 830 |
| Town | 2,908 | 2,797 / 2,895 | 2,278 / 2,548 | 2,314 / 2,580 | 2,049 / 2,493 |
| Town prefix | 1,455 | 918 / 1,256 | 354 / 726 | 351 / 633 | 309 / 545 |
| Typo | 1,455 | 1,361 / 1,444 | 949 / 1,126 | 937 / 1,128 | 546 / 775 |
| All forward | 12,000 | 10,252 / 11,064 | 8,567 / 9,720 | 8,484 / 9,499 | 7,767 / 8,978 |

The three Linux runs (`arm-matched/preflight-summary.json`) and the Photon forward (`photon-match/public-forward-results.json`) and reverse (`photon-match/public-reverse-results.json`) runs use the same pinned Go client, pools, order seed and scorer. Zero requests failed or dropped. Capillary marked one prefix response incomplete. The scores retain that response. The reverse warmup of 200 queries doesn't count. Mac and Linux throughput need separate comparisons.

| Engine | Bytes used for serving | What we counted |
| --- | ---: | --- |
| Geocodelm | 1,170,439,598 | 1,160,462,039 for the address index plus 9,977,559 for towns |
| Tachyon | 10,794,213,170 | All 220 files in the world directory |
| Capillary | 15,720,372,880 | The mounted `world.geo`. Two build reports add 6,961,759 bytes on disk but aren't mounted. |
| Photon | 106,907,115,315 | Complete import tree including 106,906,066,827 bytes of OpenSearch data |

These are logical file lengths on disk, excluding executables, source dumps and working memory. They don't measure a compressed distribution or the cost of storing an identical set of features. The mounts (`arm-matched/bench.py`), file manifest (`arm-matched/design.json`) and Photon inventory (`photon-match/inventory.json`) record what each process could read.

Photon imported 293,738,614 documents in 6 h 38 min on Java 21. A second client replayed all 18,000 queries and reproduced the ordered points and house numbers. Comparing those same fields with the published Photon run, 112 forward and seven reverse first results differed. That cost two normalized full-address hits and added one reverse hit. Search order can vary even between builds of the same version.

### Which results carried over?

The geographic test (`cap-match/breadth-report.json`) uses one mapped address per covered center. The ten-day (`cap-match/fresh-report.json`) and four-hour (`cap-match/prospective-report.json`) tests use newly created OSM IDs. The second set of tests is much harder, even with the same underlying export. The figures are normalized house hits at rank one / in the first five. Geocodelm uses the original seven-decimal reader without the later number-list and tie changes. Capillary's two forward API variants share one reverse endpoint.

| Shared export | Cases | Geocodelm | Capillary /api | Capillary /geocode | Tachyon | Photon |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Geographic forward | 147,159 | 141,827 / 143,361 | 133,416 / 134,554 | 133,660 / 134,772 | 129,326 / 132,317 | 133,161 / 136,746 |
| Geographic reverse | 147,159 | 144,545 / 144,847 | 144,659 / 144,845 | Shared reverse | 144,440 / 144,708 | 142,707 / 143,285 |
| Ten days forward | 165,821 | 26,998 / 27,237 | 31,561 / 32,083 | 31,539 / 32,054 | 27,344 / 27,838 | 28,040 / 29,000 |
| Ten days reverse | 165,821 | 15,497 / 23,696 | 14,875 / 23,512 | Shared reverse | 15,388 / 23,547 | 14,638 / 23,246 |
| Four hours forward | 8,115 | 114 / 114 | 202 / 204 | 204 / 204 | 187 / 187 | 114 / 154 |
| Four hours reverse | 8,115 | 70 / 152 | 65 / 150 | Shared reverse | 66 / 148 | 65 / 151 |

Geocodelm led on geographic forward lookup. Capillary got 114 more geographic reverse hits. With the ten-day addresses Capillary led on forward lookup and Geocodelm led on reverse. Of Capillary's 31,561 first results that matched on `/api`, 3,890 were marked as estimates. This comparison credits estimates when the number and point satisfy the same test. It doesn't require independent evidence that a building exists.

The geographic sample retained 81 incomplete `/api` and 71 incomplete `/geocode` responses. The ten-day sample retained 29 and 23 respectively. The four-hour sample had none. We did not drop those requests. The Photon checks (`photon-match/audit.py`) found no failed requests on these samples. The same-map runbook (`arm-matched/README.md`) describes the host and which files the servers could access.

## A spelling error or a noisy location

On the same geographic sample (`field-test/README.md`), we dropped, repeated, swapped or replaced one letter in the street. We kept accidental real words and excluded the 349 names with no eligible pair of letters. That left 146,810 forward queries. The separate GPS stream contained all 147,159 points with 10 m of Gaussian noise per axis. We measured the first matching number within 100 m of the original location. These are controlled changes to mapped data, not a sample of mistakes made by users.

| Same export | Edited street · first / first five | Empty | GPS with noise · first / first five | Empty |
| --- | ---: | ---: | ---: | ---: |
| Geocodelm original | 42 / 42 | 146,761 | 116,364 / 142,088 | 2,040 |
| Geocodelm spelling | 138,295 / 138,295 | 8,394 | — | — |
| Geocodelm resolving duplicates | 139,946 / 141,289 | 5,364 | — | — |
| Capillary /api | 125,234 / 126,688 | 322 | 112,944 / 141,923 | 33 |
| Capillary /geocode | 125,599 / 127,020 | 291 | — | — |
| Tachyon | 98,017 / 101,093 | 6,237 | 116,345 / 141,864 | 34 |
| Photon | 108,148 / 120,349 | 7,533 | 111,254 / 140,314 | 194 |

The original exact reader (`field-test/final.json`) matched only 42 of the edited queries. A correction that searched the same export and allowed nearby locality names on otherwise empty replies found 138,295 (94.20%). A follow-up tie rule (`field-test/choices/plan.json`) reopened ambiguous locations for a single suggested spelling, adding 1,651 correct answers to reach 95.32%. It also turned 1,379 empty replies into wrong first answers. We had already seen earlier aggregate results, so this is an exploratory gain. The original reader returned 519 answers on 6,000 deliberately conflicting town inputs. Neither of these two changes added another reply on that control. A conflict in the source doesn't prove that an address doesn't exist.

The paired study (`field-test/tradeoffs.json`) includes additional builds with different maps. In particular, the one-file model used another OSM extraction, so its 97.74% doesn't belong in this table. The two Capillary forward endpoints shared one GPS run. The 179 incomplete responses on `/api` and 154 on `/geocode` count as misses, separately from empty replies. Geocodelm matched just 19 more noisy GPS points than Tachyon, a 0.013 percentage point difference. The geographic sample gives one point per covered town and uses a house-number criterion. The area study gives each address one vote and also checks street agreement. These explain why the two noise scores answer different questions.

## How well do US school addresses match?

On 91,163 US public school addresses, the shared-export Geocodelm reader got 35.84% of postal inputs and 47.07% of GPS inputs right. Capillary led the postal comparison at 44.48%. No engine reached half in either direction on the common export. The school data test agreement with a separate public file. A campus can span several buildings, and its published point may be far from the postal entrance.

The [2025–26 NCES file](https://nces.ed.gov/programs/edge/data/EDGE_GEOCODE_PUBLICSCH_2526.zip) has 102,124 records. The selection log (`civic/coverage.json`) excludes 1,005 outside the 50 states and DC, 1,051 without the required usable fields and 8,905 duplicates. We kept the lowest school ID at each address. Of the distinct addresses, 1,428 had multiple listed points. The first 100 state and town pairs had 520 cases, the next 900 had 4,000 and the remaining 17,144 had 86,643. The [technical documentation](https://nces.ed.gov/programs/edge/docs/EDGE_GEOCODE_PUBLIC_TECHDOC.pdf) describes how the points are geocoded. Overlap with map providers is unknown.

The first three columns count the right normalized house number within 100 m. The final two check normalized street and number together. Each column has the same denominator. The school name and school ID never go to the geocoder.

| Service | Street, number, town | Plus state and ZIP | GPS | Postal street + number | GPS street + number |
| --- | ---: | ---: | ---: | ---: | ---: |
| Geocodelm, shared export | 33,856 | 32,677 | 42,914 | 32,664 | 35,258 |
| Capillary /api | 39,657 | 40,549 | 39,660 | 34,858 | 32,572 |
| Capillary /geocode | 39,702 | 40,549 | — | 34,858 | — |
| Tachyon 0.2.22 | 38,139 | 40,105 | 41,651 | 34,698 | 34,244 |
| Photon 1.3.0 | 39,206 | 39,831 | 39,635 | 33,328 | 32,551 |
| Geocodelm, shared export with registers | 42,144 | 41,172 | 67,819 | 41,154 | 54,555 |
| Geocodelm, updated map with registers | 42,123 | 40,177 | 67,733 | 40,158 | 54,396 |
| Geocodelm, US parser with registers | 57,363 | 55,594 | — | 53,593 | — |
| Geocodelm, US postal file | 56,955 | 57,259 | — | 54,930 | — |

The two judges (`civic/README.md`) agreed on all 27 combinations of engine and input for the original cohort after the auxiliary judge adopted the primary judge's trimming and case handling. The main metric didn't change. Each Capillary endpoint returned 121 incomplete postal responses. Without the state and ZIP, `/api` returned 314 incomplete responses and `/geocode` returned 259. They all count as misses. The two forward endpoints share the same GPS results. Some engines returned coordinates without a street, which can't count as a complete pair.

Additional registers brought the shared export to 45.16% from postal text and 74.39% from GPS. Both are separate from the first five rows. After seeing the first 1,000 town aggregates, we evaluated a US parser (`civic/usAll.json`). The parser improved 16,256 postal cases and lost 839 relative to the earlier updated-map build with registers, reaching 60.98%.

The separate US-only postal reader (`civic/compactAll.json`) used 764,153,393 bytes on disk and reached 62.81% on postal text. Requiring a matching street too gave 60.25%. The median read was 9,366 bytes, p95 was 18,586 and the largest read was 31,989 bytes. There were 26,660 empty replies, including 117 explicitly attributed to the read budget. Those all remain in the score. This is an exploratory US text result with additional source data, so it doesn't replace the shared-export comparison.

## New OSM addresses after the cutoff

The global model **failed the 95% target on later addresses**. For December 21–30 UTC, 223,039 new OSM nodes acquired address tags. By the cutoff 5,586 had been deleted, 865 had lost those tags, and 50,767 lacked a nonblank street, house number or city. All 165,821 remaining nodes were scored. A new mapping ID can describe an existing home or another representation of a mapped address.

The [blind replay](fresh.py) sends only `street number, city` or a longitude and latitude, with no GPS noise. The rank-one house measure uses the same 100 m and number rules as Capillary. Every empty result is a miss. The literal column requires the exact street and number on the same hit. All four runs recorded zero request failures.

| Layer and direction | Empty | Point within 100 m | Normalized house | Rate | Top five houses | Literal pair |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Map forward | 149,976 | 14,013 | 14,001 | 8.44% | 14,226 | 13,850 |
| Map reverse | 75,971 | 89,850 | 14,483 | 8.73% | 17,195 | 12,090 |
| With registers forward | 29,209 | 134,542 | 134,366 | 81.03% | 134,807 | 29,136 |
| With registers reverse | 6,268 | 159,553 | 141,348 | 85.24% | 146,833 | 22,755 |

Register abbreviations, punctuation, and case account for much of the gap between number and literal agreement. As a separate diagnostic, [normalize](names.mjs) the street and house using the **returned** register country, or no country for map hits. With a 100 m cutoff, 133,812 forward hits (80.70%) and 131,155 reverse hits (79.09%) match both normalized labels. The literal rates are 17.57% and 13.72%.

**Locality mix matters.** Denver alone contributed 67,521 rows. The ten most frequent city strings contributed 122,954. Outside those ten, the augmented build got 23,155 forward and 24,128 reverse hits in 42,867 cases (54.02% and 56.29%). Weighting all 4,258 exact city labels equally gave 56.51% and 55.16%. Shared names and spelling variations mean a label isn't necessarily one municipality.

Restricting reverse answers to points within 5 m with both labels and no rival label among the next four within twice the winning distance left 120,800 answers (72.85% coverage). Of those, 110,043 matched both normalized labels, or 91.10%. Outside the top ten localities it was 15,081 of 18,849 (80.01%). This is a diagnostic on returned results. It doesn't turn abstentions into successes or detect a sixth competitor.

### How much could ranking recover?

[Enumerating every stored candidate](availability.py) inside 100 m found a compatible number for 149,220 cases. Even a perfect selection would miss **16,601**, and only 30,770 cases have a literal pair available. Repeated identical requests cap a deterministic first answer at 148,975 forward (89.84%) and 148,778 reverse (89.72%). These are optimistic ceilings on retrieval from these exact files. Finding another street with the same house number can count. New coverage is necessary for 95%.

### What if the input doesn't name a city?

A GPS lookup has no need for a city tag. The [separate test](cityless.json) restored 39,963 previously excluded nodes with street and number but no city. Another 10,804 lacked a street or number. On the restored cases the augmented engine got 27,238 houses right (68.16%). Across all 205,784 cases, it got 168,586 (81.92%) with 9,268 empty replies. Literal pairs matched in 41,184 cases. The map alone got 18,036 normalized houses.

Removing the city requirement lowered the augmented score by 3.32 percentage points. Resampling the 4,354 occupied quarter-degree cells together 2,000 times gave a 95% percentile range of −4.45 to −1.14 points. Giving each cell equal weight instead gave 48.52% accuracy. This describes sensitivity to geographic concentration. It isn't a global sampling interval.

## What changed when the map and registers disagreed

A coordinate rounded by less than a meter can move the mapped house behind the register’s version of a neighboring door. The precision experiment (`precise-join/README.md`) checked all 186,579,697 map points against 412,543,767 register points. Storing the original coordinates to seven decimal places for 34,349,928 selected rows cost 63,440,609 bytes. This includes 867 ties or near ties. The other experiment replaced one register with a Dutch BAG snapshot (`bag-nl/README.md`) that retains letters and additions to house numbers. This added 7,873,771 bytes. The other 40 countries stayed fixed.

| Installed version | Bytes | Public reverse / 6,000 | Geographic reverse / 147,159 | Later forward / 165,821 | Later reverse / 165,821 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original with registers | 2,946,803,386 | 5,791 | 145,984 | 134,366 | 141,348 |
| Dutch replacement | 2,954,677,157 | 5,821 | 146,255 | 135,148 | **141,927** |
| Selective precision | 3,010,243,995 | 5,985 | 146,914 | 134,366 | 141,346 |
| Both | 3,018,117,766 | **5,985** | **146,914** | **135,148** | 141,894 |

The combined version restored all 194 reverse hits the original registers had cost on the public test. It recovered 930 more than the original on the geographic test, with no losses there. The number of literal pairs on that test rose from 143,014 to 146,820. The original and all three alternatives gave 4,329 public and 143,812 geographic forward hits. On later addresses, combining the changes gained 614 reverse hits and lost 68. For those newer locations the full register label helped most.

The new block store (`aligned/test.mjs`) kept 599,551,632 owner records. With borders it stores 736,720,357 rows in 343,773 blocks and 3,810,886,636 bytes. The full spatial inventory bounded reverse reads at 30,976 bytes and six ranges. Reopening these blocks reproduced the installed version’s reverse rankings on all public, geographic, ten-day and first prospective queries. The direct name index adds 374,266,252 bytes. The alternative spelling index adds 369,546,220, for a total of **4,180,432,856 bytes**. It got 4,315 public full addresses, 105,968 geographic and 134,649 ten-day forward houses on its own. It still needs locality routing for rows without a city.

### Joining the additional sources

A separate combined reader (`additions/blend.py`) starts with the two changes above, then uses stored points from the Photon export and Overture Places. Forward only tries those sources on an empty result. Reverse may change an answer if stronger evidence is much closer to the query. The additional point indexes cost 1,292,531,626 bytes, counting the shared town dictionary once.

| Test | Forward, original with both changes → combined | Reverse, original with both changes → combined |
| --- | ---: | ---: |
| Public | 4,329 → 4,329 | 5,985 → 5,985 |
| Geographic | 143,812 → 144,011 | 146,914 → 146,935 |
| Ten days | 135,148 → 137,882 | 141,894 → 142,620 |
| First four hours | 7,577 → 7,596 | 7,762 → 7,764 |

The ten-day forward gains cost no earlier hits. Reverse gained 938 and lost 212, and its literal pairs fell from 23,301 to 22,963. This is a trade for normalized house accuracy. The combined reader also replied on 385 of the 6,000 conflicting addresses, up from 378. It leaves 25,571 ten-day forward cases without a stored point. An optional interpolation returned another 9,178 estimates, 7,677 within 100 m. It also answered 2,418 more conflicts, so I would keep estimates separate from confirmed matches. None contributes to the table.

## Which gaps can other sources fill?

A missing house can mean the parser missed a stored label, another source has the point or only a range of numbers is known. They call for different responses. I’d offer stored points first and make an estimated block an explicit choice. A street range can contain a vacant lot. It also repeats the number in the request, so it gets **no credit as an independently verified house number**.

### Stored points after an empty response

The original service with 41 registers had 29,209 empty forward responses and 6,268 empty reverse responses in the ten-day sample of 165,821. Revisit those misses with each source separately. The counts overlap.

| Additional reader | Additional data | Replies | Correct house within 100 m | Extra replies on 5,622 contradictory requests left blank |
| --- | ---: | ---: | ---: | ---: |
| Conservative search of the Photon export, forward, stored rows only | 1,160,462,039 B | 1,174 | 1,111 | 6 |
| Business locations, forward | 132,069,587 B | 1,712 | 1,653 | 1 |
| Business locations, reverse | Same files | 702 | 154 | — |

The Photon search reuses the 9,977,559-byte town dictionary. It resolves locality and street interpretations before selecting a house. Weak spellings require a unique match and an exact locality and number. In the geographical sample it filled 194 of 1,067 forward blanks and all 194 matched. A stored point may already be an interpolation made by its upstream source. The distinction here concerns **new estimates made during lookup**.

The independent business reader uses [Overture Places](https://docs.overturemaps.org/guides/places/) from December 16. The 16 source files total 13,038,027,426 bytes. Of 99,022,406 rows, 18,479,717 passed the open-business and confidence filter after address checks. Extracting simple numeric addresses with a locality yielded 15,051,561 rows and 13,945,329 unique points in 181 countries or territories. A shop can be well inside its lot. Its address label helped forward lookup much more than its location helped a nearby photo. Check the [source-specific attribution terms](https://docs.overturemaps.org/attribution/) before distributing these data.

### Approximate locations when no point matched

Each row here uses the same original 29,209 forward blanks. The last column measures a different workload, where the requested combination wasn't in either source and another town had the number. An answer is suspicious even when the street exists. The test cannot prove that every such combination is impossible.

| Range method | Estimates | Within 100 m | Replies on 5,622 conflicts |
| --- | ---: | ---: | ---: |
| Interpolate between mapped numbers | 10,983 | 9,215 | 2,419 |
| Require a regular local sequence and veto conflicts | 1 | 1 | 0 |
| US address ranges | 7,580 | 7,007 | 127 |
| Argentina address ranges | 504 | 393 | 0 |
| Require the map and government estimates to agree within 60 m | 4,043 | 3,982 | 17 |

The agreement rule returns the map estimate when both sources have the same house number. **3,087 of the 4,043** fell within 30 m. Its 98.49% within 100 m applies only to the estimates returned. It covered 13.84% of the 29,209 initial blanks. Geography matters here too. On the one-per-center sample, the agreement rule made one additional estimate and it was wrong.

The US reader (`range-us/README.md`) uses 593,944,496 data bytes for 27,750,501 estimable sides of roads derived from 23,313,011 [Census 2026 TIGER/Line rows](https://www2.census.gov/geo/tiger/TIGER2026/ADDRFEAT/) and postal aliases from [2023 ZIP Code Business Patterns](https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html). The build checked 3,226 of 3,227 archives. Census returned an HTML rejection for Blaine County, Montana, and Kalawao County, Hawaii had no eligible range. The Argentina reader (`range-ar/README.md`) uses 5,251,689 bytes for 636,378 blocks in 940 towns derived from [Servicio Georef](https://www.argentina.gob.ar/georef/descarga-de-la-base-completa) under its [CC BY 4.0 terms](https://www.argentina.gob.ar/georef/condiciones-de-uso-y-licencia).

Both map interpolation methods read the existing E7 atlas. The more conservative rule found 1,232 of 11,526 deliberately hidden map addresses and missed only once among its estimates. Its single new estimate on the ten-day workload shows why hiding existing map points is a poor substitute for testing future additions. No range estimate was used to assign house numbers to GPS fixes.

The blind runner (`additions/stream.py`), paired scorer (`additions/score.py`) and agreement rule (`additions/agreement.py`) retain the complete denominators. These are supplementary trials. The original service, map-only comparison and public scores remain fixed.

## Four hours of addresses created after the freeze

The [predeclared trial](GOAL.md#prospective-check) ran on OSM hourly changes 125369 through 125372, from December 31 at 23:00 UTC to January 1 at 03:00 UTC, exclusive. Of 280,413 new nodes, 8,284 acquired address tags. Two were deleted, one lost its address and 166 lacked a required field. The four hours contributed 45, 6,216, 115 and 1,739 complete addresses. An edit to a new node is represented by its last version within the window.

| First four hours | House at 1 / 8,115 | House at 5 | Exact street and number at 1 | Empty | Failed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Map, forward | 66 | 66 | 66 | 8,042 | 0 |
| Map, reverse | 71 | 124 | 53 | 6,846 | 0 |
| With registers, forward | 7,559 (93.15%) | 7,588 | 2,085 | 435 | 0 |
| With registers, reverse | 7,744 (95.43%) | 8,005 | 1,871 | 13 | 0 |

Concord supplied 6,969 cases out of 8,115. Excluding that label, the register build got **977 of 1,146 forward (85.25%) and 825 reverse (71.99%)**. Equally weighting all 55 locality labels gave 48.68% and 51.98%. The pooled test says a lot about one mapping campaign. It does not establish a global 95% reverse rate.

[Window extraction](prospective.py) and [scoring](fresh.py) use the same ID masking, final-version filter, distance and house rules as the ten-day test. Local plans recorded model and code hashes before the first hour. The extended models and competitors are additional analyses.

## Twelve more hours of new addresses

The result from the first four hours didn't hold. With the same 41 registers, reverse accuracy fell from **95.43% to 59.82%**, and forward accuracy fell from **93.15% to 53.03%**. The first sample concentrated on one locality. In the next 12 hours, the largest locality contributed 264 of 1,635 addresses across 209 distinct locality names. Giving every name equal weight yielded 64.17% reverse and 62.47% forward. Neither window represents a random sample of homes.

We froze the follow-up (`forward-check/plan.json`) at 01:58 UTC. OSM hourly changes 125373 through 125384 (`../src/jan01/manifest.json`) cover January 1, 2027 from 03:00 up to 15:00 UTC. Of 758,212 new nodes, 5,909 acquired an address tag. By the cutoff 20 had been deleted, one had lost the address and 4,253 lacked a required field. We used the last version of each complete node and counted empty answers as misses. No ID appeared in either earlier sample. All 34,335 requests (`forward-check/results-osm-augmented-precise-suffix-both-same-same-reg-capillary-geocode-tachyon-photon.json`) across 21 combinations of engine, endpoint and direction completed with no errors, drops or incomplete responses.

| December 20 export | Text, first / first five | GPS, first / first five | Exact pair at 1, text / GPS |
| --- | ---: | ---: | ---: |
| Geocodelm, earlier reader | 198 / 205 | 182 / 232 | 194 / 161 |
| Capillary 0.14.0, API | 267 / 276 | 171 / 226 | 258 / 153 |
| Capillary 0.14.0, geocode | 269 / 280 | — | 260 / — |
| Tachyon 0.2.22 | 195 / 198 | 176 / 227 | 188 / 159 |
| Photon 1.3.0 | 206 / 214 | 170 / 225 | 196 / 152 |
| Geocodelm with extra registers | 874 / 882 | 980 / 1,051 | 795 / 773 |

The first two score columns count a matching normalized number within 100 m. The final column requires the literal street and number too. Geocodelm's six-house reverse lead over Tachyon on the common export was small. Adding registers raised its index from 1.17 GB to 3.26 GB and recovered 676 more first matches from text and 798 more from GPS. The extra source changes the comparison. A newly mapped address may already exist in a register.

### Which changes carried over?

On the original map with registers, selective coordinate precision raised reverse hits from 978 to 993. Replacing the Dutch records raised the count to 1,006. Combining both changes also gave 1,006. All four versions got the same 867 text hits. With a 32 KB read limit, alternative spellings (`aligned/forward/fold/jan01-score.json`) gave 848 first matches at a maximum of 30,947 bytes, up from 624 for the direct name index (`aligned/forward/basic/jan01-score.json`).

| Street display policy | Correct / shown | Precision | Coverage | Correct / all 1,635 |
| --- | ---: | ---: | ---: | ---: |
| Original GPS, score ≥90 | 553 / 556 | 99.46% | 34.01% | 33.82% |
| Original GPS, score ≥66 | 758 / 856 | 88.55% | 52.35% | 46.36% |
| 10 m noise per axis, score ≥90 | 476 / 479 | 99.37% | 29.30% | 29.11% |
| 10 m noise per axis, score ≥66 | 658 / 758 | 86.81% | 46.36% | 40.24% |

The street filter (`street-cal/jan01-street.json`) used at most 31,328 bytes. At the higher threshold with noise it showed three wrong streets and withheld 1,156. Lowering the threshold added 182 correct streets and 97 errors. The house reranker (`rank-tiny/jan01-score.json`) gained 21 matches with noise (690 → 711), but lost four on the original coordinates (978 → 974). Even with noise, its average accuracy per locality fell from 46.20% to 45.76%.

### Extra sources and estimates

The combined reader (`additions/fusion/plan.json`) had a separate plan, frozen at 02:44 UTC. The forward run (`additions/fusion/jan01-forward.json`) found 24 additional houses at stored points, reaching 891 of 1,635 (54.50%). Seven gains came from searching the map again and 17 came from Overture Places. The reverse run (`additions/fusion/jan01-reverse.json`) gained 15, reaching 1,021 (62.45%). Neither gave up an earlier hit.

After the stored points ran out, interpolation estimated 240 more positions. Of these, 189 were correct within 100 m and 51 were wrong. Including estimates would lift forward hits to 1,080 (66.06%) while leaving 422 blanks. Keep the estimates labeled separately. Even that broader score falls well short of 95%.

We also tested each source individually (`additions/score.py`) on the original register build's 687 empty text responses. The map supplied seven stored matches and 192 successful estimates. Overture Places supplied 19 matches from 20 attempts, the US ranges seven from 14, and the Argentine ranges none. Requiring a second source to agree on an estimate added only one hit. These tests overlap, so adding their counts would double-count houses.

## Speed and memory

### With the city in memory

On an Apple M3 Max with 16 cores and 128 GiB of RAM, the [Node 24.22.1 trial](latency.mjs) opened each whole file in a fresh process. Opening includes the file read, decompression and search structures. The operating system could cache file data. The first forward and reverse lookups use the same point, in that order. After 1,000 warmup pairs, each row covers 2,089 to 5,000 measured pairs. The first four selections are percentiles of file length in the 1,000-area panel, independent of accuracy. The last row is the largest 2 m map-only file within 32,000 bytes.

| Selected file | Bytes | Open, ms | First text / GPS, ms | Warm text p50 / p95, µs | Warm GPS p50 / p95, µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lagos, PT p50 | 35,968 | 37.24 | 0.211 / 0.248 | 2.38 / 5.21 | 5.63 / 10.33 |
| San Francisco, US p95 | 417,039 | 239.59 | 0.265 / 0.257 | 3.13 / 54.29 | 3.38 / 6.62 |
| Belo Horizonte, BR p99 | 1,586,310 | 736.05 | 0.261 / 0.240 | 3.13 / 6.79 | 3.21 / 5.83 |
| São Paulo, BR p100 | 7,623,375 | 3,529.45 | 0.294 / 0.288 | 4.25 / 9.67 | 6.79 / 11.12 |
| Greve Strand, DK 32KB | 31,970 | 35.66 | 0.222 / 0.242 | 1.92 / 3.29 | 1.71 / 3.04 |

Those microsecond lookups assume the caller has selected, loaded and decoded the correct area. The São Paulo file took over 3.5 seconds to open. A one-off lookup pays that cost even if the search itself takes only microseconds. All 25 runs (`reports/latency.json`) include the high-precision and reduced-size variants, response counts and process memory.

### Finding an area on the first lookup

We also measured automatic routing from a single file (`routed-speed/timings.json`) using the frozen 791,700,613-byte regional control. These timings belong to the earlier unmerged file. They can't be assigned to the corrected 612,963,674-byte model. One request per city in random order gave these uncached decode times. The second pass reversed the order of text and GPS.

| 1,000 cities | Text p50 / p95 | GPS p50 / p95 |
| --- | ---: | ---: |
| Text first | 9.55 / 14.72 ms | 9.76 / 14.07 ms |
| GPS first | 9.42 / 14.28 ms | 9.68 / 14.19 ms |

The reader returned a nonempty response to 992 text and 1,000 GPS requests on each pass. The same-area trials selected Laguna Hills, Charleroi, Rotterdam and Kaohsiung by address count. Reusing decoded pages on a repeat of the same 1,000 inputs reduced the median to 0.016–0.030 ms for text and 0.015–0.064 ms for GPS. All 52,000 timed calls (`routed-speed/time.mjs`) still performed the positional reads. They matched across modes and orders and reached at most 31,762 bytes. The OS page cache could be warm. This is local SSD access, with no network round trips.

### Linux ARM64 over HTTP

On this machine the fastest configuration in the scheduled comparison (`arm-matched/timings-summary.json`) preloaded the Geocodelm map. That takes about 49 seconds before the first client can use it. Reading on demand starts faster. Capillary and Tachyon opened faster still. These timings belong to the shared address export. The preloaded reader and on-demand reader agreed on all ordered points and numbers in the public accuracy replay.

The Linux design (`arm-matched/design.json`) uses an eight-vCPU ARM64 OrbStack VM on the same Mac, separate four-CPU sets for the server and Go client, 22 GiB per server without swap, read-only map mounts on SilverDisk and a shared loopback network. The file cache stays warm. No answer cache was enabled. Capillary's unmodified Go client shuffled the 12,000 public forward queries with seed 701. The load tests cycle through that mix, so fast servers see the same queries more often. The 500 warmup requests per run don't count.

| Server | Successful requests/s, three peak runs | Median | Ready, s | Peak cgroup GiB | 200/s p50 / p95 / p99, ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Geocodelm, preloaded | 19,352 / 18,078 / 19,003 | 19,003 | 49.39 | 4.98 | 2.69 / 5.44 / 7.70 |
| Geocodelm, on demand | 2,109 / 2,106 / 2,070 | 2,106 | 1.20 | 2.77 | 2.89 / 8.62 / 36.88 |
| Tachyon 0.2.22 | 1,525 / 1,634 / 1,292 | 1,525 | 0.15 | 7.43 | 3.12 / 19.36 / 51.95 |
| Capillary 0.14.0 | 1,013 / 989 / 995 | 995 | 0.23 | 10.67 | 3.31 / 59.93 / 151.40 |

The audit (`arm-matched/audit.py`) checks client logs against individual results. Peak uses 16 concurrent requests for 30 seconds per run, rotating the servers. The scheduled trial sent 36,000 queries over three minutes and timed each from its scheduled start. All four finished every scheduled request with zero errors, drops or incomplete replies. The peak runs for Tachyon included 731 HTTP 503 busy responses out of 134,433 attempts. Only successes contribute to throughput. The other peak runs completed without errors or incomplete responses.

Startup is median time to readiness across the four launches. Memory is the largest cgroup peak across those runs, including charged file cache, and doesn't measure private heap. The VM and its shared filesystem especially affect engines that read many small files. These measurements don't establish a lead on other machines or relative to the original published throughput. Reproduction and command ordering (`arm-matched/README.md`)

### One worker under 512 MiB

The memory trial (`arm-matched/memory-summary.json`) gives each service one worker, 512 MiB with no swap and the same four-CPU allocation. The cap includes charged file cache. Each process reached the cap. We excluded the preloaded Geocodelm mode because the decoded data alone exceed it. A fresh run at concurrency eight followed 200 warmup queries. Separate fresh processes then tested 5, 10, 25, 50, 100 and 200 scheduled requests per second, for 30 seconds each. A passing step requires ≥95% completion and a p99 at or below 1.5 s under the pinned client rules.

| Engine | Successful/s at concurrency 8 | Peak failures / attempts | Highest passing step | Completed at 200/s |
| --- | ---: | ---: | ---: | ---: |
| Geocodelm, on demand | 536.3 | 0 / 16,096 | 200 | 6,000 / 6,000 |
| Tachyon | 189.9 | 546 / 6,255 | 100 | 5,217 / 6,000 |
| Capillary | 121.9 | 0 / 3,660 | 100 | 1,042 / 6,000 |

Geocodelm's p99 was 56.03 ms at the highest scheduled rate. The client penalized failed scheduled requests with two seconds. At 200/s, Capillary's 4,958 unsuccessful requests included 1,863 that the client couldn't send in time. Tachyon lost 783. These are short intervals under one host's specific memory accounting. The 200/s step was the highest rate tested.

### Reusing buffers on demand

A second reader (`lean-reader/README.md`) reuses decoded page buffers and stores directories in typed arrays. It reads the same 1,170,439,598-byte data file set. In a separate Linux run, we gave this reader and the original one the same smaller V8 heaps (4 MiB young, 96 MiB old). Both matched the original ordered results for 12,000 forward and 6,000 GPS requests (`arm-matched/supplement/preflight-summary.json`).

| One worker, 512 MiB | Successful/s at concurrency 8 | p99 at 200/s | Completed at 200/s |
| --- | ---: | ---: | ---: |
| Original reader, smaller heap | 451.5 | 83.61 ms | 6,000 / 6,000 |
| Reused buffers, smaller heap | 1,548.3 | 13.53 ms | 6,000 / 6,000 |

Both hit the cgroup limit during the concurrency test (`arm-matched/supplement/memory-summary.json`). Neither returned an error. With four workers and 22 GiB, the new reader handled 5,708, 5,680 and 5,805 requests/s (`arm-matched/supplement/timings-summary.json`). All 36,000 scheduled requests finished, with p50 / p95 / p99 of 3.03 / 7.35 / 19.88 ms. These trials ran after the comparison above, so we keep this experimental reader separate from the main results.

### House numbers and streets within 25 metres

We rescored the first results from the shared December 20 export. The original charts require the normalized house number within 100 m. Here the street must also match after Unicode NFKC normalization, case folding and whitespace cleanup. Empty results and missing street names count as misses. We kept all 4,363 full addresses and 6,000 reverse requests in the denominators. This follow-up measures retrieval of known addresses. It doesn’t estimate coverage of new buildings or accuracy with noisy phone GPS.

| Engine | Address within 25 m | GPS within 25 m | Address within 10 m | GPS within 10 m |
| --- | ---: | ---: | ---: | ---: |
| geocodelm | 4,253 (97.48%) | 5,971 (99.52%) | 4,205 | 5,971 |
| Capillary | 4,228 (96.91%) | 5,960 (99.33%) | 4,163 | 5,960 |
| Tachyon | 4,200 (96.26%) | 5,919 (98.65%) | 4,142 | 5,913 |
| Photon | 4,181 (95.83%) | 5,922 (98.70%) | 4,110 | 5,922 |

### Reading the same house index offline

The [v1 snapshot](../../scripts/datasets.md) has 1,160,462,039 bytes of address data and a 9,977,559-byte town dictionary. All three experimental readers returned identical ordered coordinates and house numbers for 12,000 mixed text queries and 6,000 GPS points. Each used the matched experiment’s tie rule for a street named after its city at coincident coordinates.

| Reader | Open | Peak RSS | Mixed text p95 | GPS p95 |
| --- | ---: | ---: | ---: | ---: |
| Lean, reading pages from disk | 0.46 s | 320 MiB | 1.076 ms | 0.622 ms |
| Original disk reader | 0.55 s | 591 MiB | 2.698 ms | 1.228 ms |
| Preloaded | 45.58 s | 4.15 GiB | 0.152 ms | 0.122 ms |

Each row is one fresh Node 24.22.1 process on an M3 Max with the network blocked. We timed synchronous calls after opening the index and left the OS file cache intact. Peak resident memory includes Node and the replay driver. It isn’t a minimum RAM requirement. The separate four-worker HTTP throughput test peaked at 4.79 GiB for the preloaded server.

### Server memory on macOS

On January 2, 2027 UTC we ran one fresh process per geocoder on the same M3 Max with four workers each. We used the [same worldwide data](#all-four-engines-on-the-same-address-export) and the [native server configurations](#native-macos-over-http), including geocodelm’s preloaded index. The [interactive chart](https://cyrusnuevodia.github.io/geocodelm/comparison.html#memory) switches between the two measurements below.

| Server | Footprint at startup | Peak footprint | Resident at startup | Peak resident |
| --- | ---: | ---: | ---: | ---: |
| geocodelm | 4.24 GiB | 4.33 GiB | 4.69 GiB | 4.79 GiB |
| Tachyon 0.2.22 | 7 MiB | 51 MiB | 18 MiB | 7.79 GiB |
| Capillary 0.14.0 | 6 MiB | 251 MiB | 2.39 GiB | 31.51 GiB |
| Photon 1.3.0 | 488 MiB | 2.80 GiB | 525 MiB | 32.60 GiB |

[Physical footprint](https://developer.apple.com/videos/play/wwdc2024/10173/?time=144) excludes clean file pages the OS can reload. Resident size (RSS) includes mapped pages in RAM. Each Capillary worker maps the same index, so RSS can count a shared page four times. Its 31.51 GiB peak does not imply that much unique memory. Geocodelm decodes the index into shared memory at startup, which raises its footprint. The [SDK and Worker](#memory-with-the-javascript-packages) skip this preload.

We sampled each server with `proc_pid_rusage(RUSAGE_INFO_V4)` as soon as it was ready, before the first search. We recorded `ri_phys_footprint` and `ri_resident_size` at startup, `ri_lifetime_max_phys_footprint` after the last response and `wait4`’s `ru_maxrss` in bytes at exit. The Go client ran in a separate process. OS caches stayed intact.

An initial fixed-rate trial had 256 Capillary GPS timeouts, so we reran every engine with the same closed-loop client. Capillary’s public v3 client used its 12,000-query stratified sample (seed 301), then all 6,000 shuffled GPS points (seed 701). Both phases used four requests in flight, a limit of five results, a 30-second timeout and no warmup. We kept the [four-port routing](#capillary-on-apple-silicon). Each Capillary worker served 4,500 requests. All four servers completed both phases with identical query IDs and zero errors, drops or incomplete responses. Each engine returned the same first match as in its original replay for every query. Two Photon responses changed below first place. The separate latency tests still use scheduled arrivals.

The local receipts in `ram-physical-v004/<server>/receipt.json` include the byte counts and response hashes. The SHA-256 of the sorted query ID lists was `048fd4d3989245d44645961ff71651f05680647cc079c59aeb081cef80a62e6a` for every server.

### Memory with the JavaScript packages

A fresh Node 24.22.1 process on the M3 Max peaked at **178 MiB RSS** with the v0.0.4 source build, down from **354 MiB** with v0.0.3. This includes Node, the input panel, networking and both package caches. We alternated the first 500 complete addresses with the first 500 GPS points, waiting for each response. The new run began at 52 MiB, reached 126 MiB after the first pair and received 2,205 partial responses. The two directions had medians of 31.6 and 31.9 ms, 22,912 and 23,296 bytes, and two requests each. The SDK reads a small region block in parallel with the address block.

The [combined Worker](../../apps/worker-geocoder/) used the same workspace packages. Wrangler 4.177.0 reported 610 KiB gzip, excluding the separate fallback assets. Local workerd 2026-12-17 made 2,344 successful range requests to the public R2 endpoint across **1,015 queries with four in flight and zero resets**. The first 1,000 queries used the same panel. The final 15 exercised ordinary places, partial addresses, misses, open water and coastal locations. The sampled peak was **64.8 MiB** and **44.1 MiB** remained after collection. These are V8 heap, buffer and WASM measurements inside the isolate. No reverse WASM memory was instantiated during this run. A map outage, explicit preload or reverse batch can still open the offline model.

In a separate stress run we served identical R2 ranges from local files for all 10,363 queries, four at a time. The Worker completed with no resets under a 64 MiB workerd limit. With the usual 128 MiB limit, a later garbage collection let the sampled peak reach 97.1 MiB. Both retained 40 MiB. The SDK preserved the exact coordinates of all 4,359 address matches and 5,996 GPS matches from the reader. This measures agreement with the reader. The [reference scores](#deployed-geocoding) below measure accuracy.

Build the [Worker bundle](../../apps/README.md#one-worker-for-addresses-and-gps), then run this from the repo root with the public panel. This test contacts R2.

```sh
node evals/runtime/workerd-isolate-mem.ts datasets/worker-geocoder --worker-only --r2-panel=datasets/streets/scratch/panel.jsonl
```

To repeat after `just build`, use the [public panel below](#deployed-geocoding) with `GEOCODELM_DATA` unset.

```sh
node --input-type=module <<'JS'
import { readFileSync } from "node:fs"
const [addresses, points] = readFileSync("datasets/streets/scratch/panel.jsonl", "utf8").trim().split("\n").map(JSON.parse)
const { geocode } = await import("@geocodelm/forward")
const { reverseGeocode } = await import("@geocodelm/reverse")
for (let i = 0; i < 500; i++) {
  await geocode(addresses[i].q)
  await reverseGeocode(points[i].lat, points[i].lon)
}
console.log(Math.round(process.resourceUsage().maxRSS / 1024), "MiB peak RSS")
JS
```

### Deployed geocoding

On January 2, 2027 UTC, the public `geocodelm-data` bucket contained **305 objects totalling 7,276,262,012 bytes**. We summed every object in the listing across all prefixes, including the optional archive, reader, country files and notices. The [v8 manifest](https://data.geocodelm.cyrusnewday.com/v8/manifest.json) extends the [v7 address index](https://data.geocodelm.cyrusnewday.com/v7/manifest.json). The v6 direct lookup files duplicate data to avoid extra round trips.

| R2 prefix | Bytes | Contents |
| --- | ---: | --- |
| v1 | 1,290,958,595 | Offline archive, country files and notices |
| v2 | 316,438,634 | Number and street indexes |
| v5 | 1,735,067,363 | Shared tiles, routes and town data |
| v6 | 3,881,009,771 | Reader and direct lookup blocks |
| v7 | 7,666,418 | Directory and city buckets |
| v8 | 45,121,231 | SDK place metadata, directory, manifest and notice |

Compared with the [local serving files](#all-four-engines-on-the-same-address-export) for Tachyon, Capillary and Photon, this uses **33%, 54% and 93% less storage**, respectively. These percentages use unrounded bytes and each competitor as the denominator. The offline reader only needs the 1.17 GB index and the installed reader.

We sent every complete address and GPS point in the pinned public replay through the default Node reader over HTTPS to `data.geocodelm.cyrusnewday.com`. Two streams ran concurrently on an M3 Max with Node 24.22.1, one sequential reader per direction. Both started with empty caches, kept decoded pages in memory and shared Node’s connection pool. We disabled persistent directory caching and left request and byte limits unset. Timings include the first connection, range requests, decoding and ranking. They exclude installation and opening the reader. Network location and Cloudflare cache state can change these results.

| Input | First correct | Errors | Median / p95 | One GET | Median / p95 body bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Address → GPS | 4,321 / 4,363 | 0 | 34 / 200 ms | 4,004 | 20,480 / 51,341 |
| GPS → address | 5,973 / 6,000 | 0 | 35 / 119 ms | 5,970 | 20,480 / 34,816 |

Of 10,363 queries, 10,329 transferred less than 128,000 body bytes. The 34 larger queries were all forward searches. We checked the normalized number and a 100 m radius against the reference, ignoring the street name. Empty results and errors count as misses. Percentiles use nearest rank. These public cases informed development. The [local server timings](#native-macos-over-http) use a different load and transport.

To reproduce from the repo root, prepare the [pinned inputs](README.md#blind-replays) first. This makes thousands of public requests.

```sh
bash scripts/restore-dataset.sh reader
runner=evals/streets/on-demand
out=datasets/streets/scratch
uv run --no-project --with orjson --with zstandard python "$runner/panel.py" --full > "$out/panel.jsonl"
node "$runner/deployed.mjs" "$out/panel.jsonl" > "$out/deployed.jsonl"
uv run --no-project --with orjson --with zstandard python "$runner/score.py" "$out/deployed.jsonl"
```

### Reading house data on demand

The [v6 reader](../../scripts/datasets.md#geocoding-on-demand) downloads a median of one range for a street address, GPS point or town name. The 97,644-byte installation includes the engine, license and a 52,591-byte GPS directory. Opening the reader makes no network requests.

**Live HTTPS results**

We ran the same 150 public queries against [Cloudflare R2](https://data.geocodelm.cyrusnewday.com/v6/manifest.json) on an M3 Max with Node 24.22.1. Every lookup finished with `maxBytes: 128_000` and returned the same ordered results as the offline reader. Each payload includes all map response bodies, excluding HTTP headers and the one-time install.

| Input | New connection | Cold reader | Warm reader | Immediate repeat | Cold payload |
| --- | ---: | ---: | ---: | ---: | ---: |
| Address → GPS | 172 ms | 34 ms | 33 ms | 0.17 ms | 20,480 B |
| GPS → address | 173 ms | 36 ms | 35 ms | 0.10 ms | 20,480 B |
| Town → GPS | 133 ms | 30 ms | 29 ms | 0.09 ms | 6,256 B |

The table shows medians. A new connection starts a separate Node process per query and times the lookup after opening the reader. This includes connection setup. Cold readers have an empty page cache but can reuse connections. A warm reader handles a different query, so it only saves work if the two lookups share data. An immediate repeat reuses the exact pages and made zero GETs in both rounds.

| Input | State | Median / p95 latency | Under 50 ms | One GET | Median / p95 payload |
| --- | --- | ---: | ---: | ---: | ---: |
| Address → GPS | New connection | 172 / 408 ms | 0 of 50 | 47 of 50 | 20,480 / 22,829 B |
| Address → GPS | Cold reader | 34 / 147 ms | 74 of 100 | 94 of 100 | 20,480 / 22,829 B |
| Address → GPS | Warm reader | 33 / 192 ms | 68 of 98 | 92 of 98 | 20,480 / 22,829 B |
| GPS → address | New connection | 173 / 258 ms | 0 of 50 | 50 of 50 | 20,480 / 32,768 B |
| GPS → address | Cold reader | 36 / 125 ms | 83 of 100 | 100 of 100 | 20,480 / 32,768 B |
| GPS → address | Warm reader | 35 / 115 ms | 87 of 98 | 98 of 98 | 20,480 / 32,768 B |
| Town → GPS | New connection | 133 / 574 ms | 0 of 50 | 45 of 50 | 6,256 / 91,053 B |
| Town → GPS | Cold reader | 30 / 299 ms | 84 of 100 | 90 of 100 | 6,256 / 91,053 B |
| Town → GPS | Warm reader | 29 / 118 ms | 82 of 98 | 88 of 98 | 6,256 / 24,432 B |

Cold and warm medians can swap order because the network varies between requests. In v5, all 50 address pairs and all 50 GPS pairs transferred the same number of bytes either way. The warm GPS query was faster in 27 of the 50 pairs, even though its overall median was a millisecond higher.

**How the reader saves a round trip**

A complete address selects a 20,480-byte block containing the labels and coordinates. Different ways to split the house number from the street select the same block. The scorer checks the full strings and breaks ties in the original map order. GPS uses the installed directory to select a rectangle with a 100 m overlap, so points near a boundary still need only one range. For primary town names, the reader fetches a 6,256-byte block of first results computed by the offline scorer.

The [current directory](https://data.geocodelm.cyrusnewday.com/v7/manifest.json) lets broader address searches reuse the same tiles as exact matches. This cut total R2 storage from 8.54 GB to 7.23 GB, including the 3.88 GB of direct lookup files. The [offline index](../../scripts/datasets.md#download-the-offline-index) and the servers used in the other benchmarks still use the original 1.17 GB map.

**Larger local replay**

We served the same ranges from local files with a fresh reader per query and no byte limit. All 13,271 results matched disk, including empty results. **13,229 (99.7%)** were below 128,000 bytes. This tests consistency with the offline reader. Both can return an incorrect address. These panels include the public queries used to tune the reader.

| Input | One GET | Below 128 KB | Median / p95 payload | Largest payload |
| --- | ---: | ---: | ---: | ---: |
| 4,363 addresses | 4,000 | 4,323 | 20,480 / 52,129 B | 1,018,507 B |
| 6,000 GPS points | 6,000 | 6,000 | 20,480 / 34,816 B | 73,728 B |
| 2,908 towns | 2,667 | 2,906 | 6,256 / 91,053 B | 895,865 B |

The separate mixed forward panel includes short prefixes. All 12,000 results matched disk with one shared reader. Sharing the smaller tiles cut total transfer from 1.50 GB to 599 MB. Requests increased from 55,588 to 56,429. The largest lookup used 425 GETs and 3.76 MB. Use [per-query limits](../../scripts/datasets.md#geocoding-on-demand) or the offline map if broad searches would cost too much.

**Reproduce the live comparison**

We sorted public Capillary queries by a fixed hash and selected positions 101–150 per direction. Each of the two normal runs alternates which reader goes first. We pooled the two runs, excluding the first shared lookup of each direction per run from warm timings. The connection test ran once, between the two normal runs. Percentiles use nearest rank. We disabled the reader’s disk cache. Cloudflare’s edge cache and the operating system’s DNS cache could be warm throughout.

Run these commands from the repository root with the [pinned replay inputs](README.md#blind-replays).

```sh
bash scripts/restore-dataset.sh reader
bash scripts/restore-dataset.sh houses
uv run --no-project --with orjson --with zstandard python evals/streets/rivals.py prepare
uv run --no-project --with orjson --with zstandard python evals/streets/on-demand/panel.py > datasets/v6/panel.jsonl
runner=evals/streets/on-demand/bench.mjs
MAX_BYTES=128000 node "$runner" datasets/v6/panel.jsonl > datasets/v6/first.jsonl
FRESH_CONNECTION=1 MAX_BYTES=128000 node "$runner" datasets/v6/panel.jsonl > datasets/v6/connect.jsonl
MAX_BYTES=128000 node "$runner" datasets/v6/panel.jsonl > datasets/v6/second.jsonl
```

### Native macOS over HTTP

On the same M3 Max, each server had four workers. macOS could schedule the client, servers and background threads across the whole machine. Photon used Java 21 with an active processor count of eight and a 22 GiB maximum heap. Geocodelm and Tachyon ran first, rotating their order between phases. Photon ran next and Capillary ran separately on the same machine. Each timing below comes from one run, with a new process per phase and OS file caches retained. Keep comparisons within this table.

| Server | Successful/s at peak | Peak attempts | Forward p50 / p95 / p99, ms | GPS p95, ms |
| --- | ---: | ---: | ---: | ---: |
| Geocodelm, preloaded | 33,896 | 1,016,931 | 1.72 / 2.95 / 4.46 | 3.51 |
| Geocodelm, on demand | 2,905 | 87,258 | 1.76 / 7.11 / 33.17 | 5.72 |
| Tachyon 0.2.22 | 2,746 | 83,372 | 1.56 / 9.91 / 24.69 | 6.05 |
| Capillary 0.14.0, four ports | 1,513 | 45,456 | 1.57 / 29.29 / 105.42 | 5.15 |
| Photon 1.3.0 | 342 | 10,269 | 4.34 / 28.38 / 45.22 | 7.06 |
| Geocodelm, alternate preload | 33,915 | 1,017,488 | 1.70 / 2.92 / 4.40 | 3.53 |
| Core, preloaded | 35,090 | 1,052,714 | 1.67 / 2.90 / 4.90 | 3.34 |
| Core, on demand | 3,585 | 107,604 | 1.80 / 5.95 / 27.56 | 6.22 |
| Core, alternate preload | 36,635 | 1,099,093 | 1.77 / 3.09 / 4.88 | 3.56 |

The first five rows compare the services from the shared address export. The preloaded reader matches the Linux implementation. The alternate preload uses more memory. The final three rows use the older 861,238,708-byte core from the published-query replay. Geocodelm and Tachyon receipts (`tachyon/measurements.json`) · Photon receipts (`photon-match/native-timing/summary.json`)

Peak used 16 concurrent requests for 30 seconds. Tachyon returned 947 HTTP 503s, which we excluded from successful throughput. All other peak requests completed. We measured latency separately from the scheduled arrival time of each request, including delays in the client. Every server completed all 36,000 forward searches at 200/s and 6,000 GPS searches at 100/s.

The Photon audit (`arm-matched/verify-photon.py`) sorted the original concurrent replies by request ID in memory because the sealed checker expected rows in dispatch order. Every ID appeared once, and every phase matched its log. All 18,000 first results matched the original local replay. Query 31396 changed at ranks four and five. Every per-query score stayed the same.

#### Capillary on Apple Silicon

The original macOS run used one port with four independent `SO_REUSEPORT` listeners. Each loop opened a listener, but the counters showed that one loop handled every request in each phase. The receiving loop varied between starts. We reproduced this on the same Mac without Capillary or HTTP. In each of three trials we bound four TCP listeners to one loopback address and port with port reuse enabled. All 256 fresh connections went to the last listener in each trial. The original timing (393 successful searches/s at peak, 131.90 ms text p95, 5.27 ms GPS p95) measures one active loop. The table and charts use the four-loop rerun.

We used [Capillary 0.14.0](https://github.com/IchoTolotos/capillary/tree/465404fc5d2526605c274a747388d5d0e9b80d72) with Blood 0.0.23 for macOS arm64. In a copy of `server.blood`, we replaced both Linux `/proc/self/exe` references with the local binary path `./capillary-local` and bound the listener to loopback (IPv4 address 2130706433). For the rerun we changed the port passed to `run_loop` from `port.to_u16()` to `(port + i).to_u16()` for loop indices 0 through 3. The four loops share one process and map. No search or ranking code changed. We built `capillary.server.main` in release mode and used the same 15,720,372,880-byte world index as on Linux (SHA-256 `0eedd80026209909f3d5d00445cb88bdb868b1e0a3d63b7201c41bae058ce55f`).

Each phase started `./capillary-local WORLD 18745 4 STATE planet --no-warm` with a fresh state directory. We used `GOMAXPROCS=4`, seed 701 and phases `quality`, `houses`, `peak16` and `sustained 200 180`. We changed only routing in the Go client used for Photon. It prepared four URLs per query before timing. Each fixed-count or scheduled request went to port `18745 + (request ID % 4)`. Each of the 16 peak clients kept its own connection to port `18745 + (client number % 4)`. There was no proxy. This measures explicit client-side distribution, which can queue work differently from a shared listener.

We summed the little-endian search and reverse counters at offsets 0 and 8 in each 512-byte slot of `planet.counters`. Totals include warmups. Each worker received 9,000 timed text queries and 1,500 timed GPS queries.

| Phase | Loop 0 | Loop 1 | Loop 2 | Loop 3 | Warmups included |
| --- | ---: | ---: | ---: | ---: | ---: |
| Text accuracy | 3,000 | 3,000 | 3,000 | 3,000 | 0 |
| GPS | 1,550 | 1,550 | 1,550 | 1,550 | 200 |
| Peak | 11,602 | 10,894 | 11,615 | 11,845 | 500 |
| Sustained | 9,125 | 9,125 | 9,125 | 9,125 | 500 |

All 12,000 text and 6,000 GPS accuracy responses matched the archived Capillary ranking by ordered coordinates and house numbers. No requests failed, dropped or returned incomplete results in the four-port rerun. Local receipts, counters and raw records live under `datasets/streets/scratch/cap-four/<phase>/`. The original shared-port results remain under `cap-mac/`.
