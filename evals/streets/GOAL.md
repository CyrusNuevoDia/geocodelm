# Verify an offline address geocoder

Run this audit from the root of the geocodelm checkout. Follow the reproduction commands in `evals/streets/README.md`. Inspect the actual built files and emitted scores, and run `node evals/streets/verify.mjs`. For each check, give PASS, FAIL or UNVERIFIED, with the measured numerator, denominator and counterexamples where appropriate. No missing evidence counts as a pass. Separate an experiment that ran successfully from an accuracy target reached and from a competitive win.

## Required evidence

1. Confirm 125 development cities, 100 pilot cities and 900 additional cities have disjoint IDs and appeared in the frozen roster before scoring. Compare the roster with `datasets/streets/scratch/panel.json` (SHA-256 f605964ad482f77a56a5fc9560d1ca52d1ca5c66f5abddcb520cea31cb3677f7). Include all 1,000 evaluation cities, even when scores or sizes miss the targets. Count eligible address records, missing labels, failures and exclusions. Never put an answer, query list, test ID, or hand correction of a benchmark example in a model or serving index.
2. On the same complete street-and-number cases, score the first address within 100 m with matching house number. Treat abstentions, unknown streets and wrong numbers as misses. Report exact label agreement separately from a point-only estimate. Require both the city mean and pooled rate to reach 95% in the pilot and the full cohort for a 95% claim. List individual cities passing both 95% and 1,000,000 bytes. Give separate results for different sources, time snapshots and overlapping versus unseen records. Count every dependency in the byte totals or break it out.
3. Compare at least three real serialized sizes with decoded outcomes against a high-precision baseline. Select by address accuracy first, then the smallest download on the same accuracy tier, then latency. Record cold and warm timings, hardware, shared data and any changes in reversibility. Verify full label round trips and bounded coordinate error. Averages must not hide giant cities.
4. Compare reverse house and street hits against nearest point on the register, both as observed and with reproducible GPS noise. Show any abstention as lost coverage. Require improvement on both pooled and equal-city reverse house accuracy for a reverse win. Report noisy and unperturbed separately.
5. Demonstrate expansion beyond the roster. The index must build from the complete location source without consulting the roster, handle areas without city polygons, address collisions and tile edges, count omissions, and serve real offline forward and reverse queries in unselected places. Report city and global data sizes separately. Verify the process from source hashes or a documented snapshot. Keep generated data out of Git. Do not publish.
6. Replay the complete 12,000 forward and 6,000 reverse queries from IchoTolotos/capillary commit 465404fc5d2526605c274a747388d5d0e9b80d72, preserving IDs and query text. Use only actual client inputs (no gold city, country, coordinates, number or kind hints beyond the corresponding public endpoint). Recompute Capillary, Tachyon and Photon scores from their published rows under identical distance and normalization rules. Report every category, including misses, prefixes and typos, plus timing caveats. Keep development separate. Only call geocodelm first on address accuracy if it beats all three on both full-address normalized house top-1 and reverse normalized house top-1. An overall lead also requires higher overall top-1 and top-5, with the non-place false positives disclosed. Never infer a speed win from incomparable hardware.
7. Run the scoped regression tests and repository checks. Explicitly label any prototype limitations, freshness, licenses, source overlap, gaps in geographic coverage, and remaining uncertainty. Prioritize accuracy over bytes over speed. Report a failing target honestly and identify what still blocks it.

Optional evidence includes trustworthy house confidence with coverage, small incremental updates, mobile runtime measurements and a new independent stress set. Always report the raw outcomes of the required checks even when an optional test is stronger.

## Predeclared expansion

Use the joint model at 2 m for the expansion gate. Show the absolute best result as well as a practical size choice. For that choice, preserve forward accuracy within 0.01 percentage point and reverse house accuracy within 0.1 percentage point of the unquantized joint model, both pooled and equal-city. Report noisy reverse separately. Also show the smallest files meeting the forward target alone, with any losses in reverse accuracy explicit. Use identical parameters across cities.

After the 1,000-city check, try the frozen 2 m joint and 99 m compact mapped configurations in every other eligible area, then report the below-threshold areas separately. The extension roster SHA-256 is c4cfa427845a9f6b4f2e7bbb1c47c2665eb74121031fc177038c16fcc28a45eb. Keep zero-case areas in the inventory, excluded from rates. A complete run means all source-defined areas are accounted for. It does not imply worldwide house coverage.

The user also considers 32 KB a good size for two-way lookup. Record how many files fit 32,000 bytes, how many of those reach 95% forward, and how many reach 95% in both directions. Keep the original size criteria and add compact mapped 2 m to both extension cohorts so this choice can be measured outside the first 1,000 areas.

## Additional download check

Independently of the polygon scores, attempt an offline neighborhood at each of the 237,941 GeoNames points. Run 100, then 1,000, then the rest, using a deterministic ordering by ID hash. Include OSM and the center country's register when available. Keep postcodes. Cap each complete file at 32,000 bytes and its usable radius at 5 km. Keep a 103 m border for reverse lookup at 2 m tolerance. Verify file integrity and decoded field counts, check centers and radii, account for every source ID exactly once and report missing and sparse coverage. Test real lookup and edge behavior on the files. Report how many points have at least 1, 100 and 1,000 usable addresses. This measures construction and coverage. It cannot promote neighborhood results to whole-city accuracy claims.

## Snapshot sensitivity

Keep the original global submission fixed. Replay the exact same masked inputs on the December 8 Layercake build without node changes and on the GraphHopper Photon release 261220, the OSM export date named by the competitor report. Give the latter every numbered centroid, including multiple positions, with the original reported street, number, city and postcode only. Use the same serving code, town file, quantizer and scoring. Compare the results separately from the primary trial without tuning any rankings on them.

Also replay Photon release 261206 under the same rules to isolate the effect of two weeks of updates within the same export series. Report newer third-party benchmark summaries separately when paired rows aren't available.
## Routing and network checks

After the catalog is built, test whether a caller can actually choose one 32,000-byte neighborhood. Store a separately measured directory of centers and usable radii. A location routes to the closest center whose usable disk contains it, breaking ties by the lower GeoNames ID. A structured forward query uses the first exact town name match and its country code to choose one such disk around the town center. It supplies only the street and number to the local decoder. A reverse query supplies only its own longitude and latitude. Never use the forward target coordinates to choose a file, retry another disk on a miss, or ask the planet index for help.

Replay the same post-cutoff addresses with no new tuning. Report missing routes, responses, normalized house accuracy overall and inside routed requests, and literal label agreement separately. Show the original augmented engine on exactly the routed subset. These are diagnostic comparisons. The structured input and area selection differ from the free-text task.

Use the pinned Go client on loopback to compare the order, coordinates and numbers in every returned hit against the fixed public replay. Test all 12,000 forward and 6,000 reverse requests. Give the machine, worker count, errors and wall time. Measure throughput separately from address accuracy and avoid cross-hardware speed claims.
## Prospective check

Before midnight UTC, freeze the two global engines and the scorer for four hours of OSM node creations starting at 23:00 UTC on December 31, 2026 and ending just before 03:00 UTC on January 1, 2027. The hourly replication sequence was 125367 at 22:00 UTC. Check the timestamp on each state file. Count creations that ever acquired an address, use the final version before the cutoff, and account for deleted, stripped and incomplete addresses. Use all remaining nodes with nonblank street, house number and city. No changes to the engines, indexes, matching rules or sample window after observing inputs.

Use the same blind text and coordinate contract and scoring as the ten-day post-cutoff trial. Match at rank 1 within 100 m with normalized house numbers, keep literal street and house agreement separate, and compare the core with the 41-register build. Report denominator, failures, abstentions, hours and concentration by locality. These four hours check new mapping activity. They are too short to estimate worldwide accuracy.

The following SHA-256 identities were recorded locally before the window opened. There is no independent timestamp authority.

| Input | SHA-256 |
| --- | --- |
| Serving source | `275c0a050b6d42402c4a245a555f6f29dd167e1f8c9fc42fb4af6693b55016db` |
| Core | `a606701439af0df47e97c6994b09c68fbcabcc8ebd51b838ce5e636c63dcd1ed` |
| With registers | `983191cb406434ba64564e256c09b62e1b68b6a1fecd295055fe74b8416ea4ab` |
| `rivals.py` | `d6dc5a6dc504ea5aa38a2d8b77bb9710dacb614b82d4f9102cb9394e26e0013c` |
| `fresh.py` | `4b6d0ec899bfb1995a549b68739fd54d3d28315c6fa43cf645b4f11685b5415e` |
