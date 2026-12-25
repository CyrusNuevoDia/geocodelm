# The final reverse packages, with cities called by their own names

`reverse/final` with one fault mended: a city's centre gave the name of the district, borough or suburb it stands in. The map and its borders are made as before, see `reverse/final/NOTES.md`. This file says only what differs. The packages have the same files and the same functions, but `map.bin`, `map.wasm` and `index.js` only work with each other, so replace all of `dist` at once.

## Rebuild

```sh
cloud/run cpu=32 memory=128 minutes=12 note=reverse-names -- reverse/final2/build/sizes.sh   # the four packages, 3 minutes
cloud/run cpu=16 memory=48 minutes=8 note=reverse-names -- bash reverse/final/build/judge.sh reverse/final2/2mb reverse/final/2mb
cloud/run cpu=4 memory=16 minutes=6 note=reverse-names -- node reverse/final2/build/centres.ts reverse/final2/2mb reverse/final/2mb
```

`sizes.sh` reads the graphs and tables that `reverse/final/build/all.sh` left in `reverse/final/work`, so keep that folder.

## The rule

A package already held cities known only by a circle, such as Karachi. Now a city also gets a circle if the finished map calls its centre something else, and in the middle of that circle the city wins over the area. `plan.cpp` asks the simplified map itself, so names lost at 1 and 2 MB come back too.

- **Which cities**: those of cities500 that aren't sections of a city, with 15,000 people or more (5,000 at 5 and 10 MB), if they have more people than the settlement the area is named after. An area that is only an administrative unit counts as nobody, so Kirklees gives way to Huddersfield. The seat of a country or region counts double.
- **Far from the larger town**: a city with fewer people still gets a circle if it stands beyond everything built up around the town its area is named after. Laiwu, in the area of Jinan, is one. At 1 MB only those of 50,000 or more.
- **How large**: about a third of the circle's reach, from 0.8 km for cities up to about 40,000 people to 5 km from about 2.3 million. Beyond that every area keeps its name.
- **Between the two**: the inner half of the middle is always the city's. In the outer half an area keeps its name where its own centre is nearer for its size, so Shibuya's station is still in Shibuya (but in Tokyo at 1 MB, probably because centres are stored more coarsely there).
- **Not in the inner half of a larger city's middle**: a district there gets no circle of its own.
- **Never into another region or country.** Region and country come from the map as before.

The constants are in `core()` in `src/towns.h`. They were chosen by reasoning and tried once, not fitted.

## Scores

24 December, old (`reverse/final`), then new. Nothing here has seen the held rows.

| | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| Bytes after brotli, new | 998,383 | 1,996,105 | 4,982,445 | 9,339,759 |
| Own name at the centre: 562 cities of 1,000,000 or more | 83.1, 98.4 | 83.3, 98.6 | 83.3, 98.4 | 83.5, 98.4 |
| 5,885 of 100,000 | 88.4, 96.5 | 88.7, 96.7 | 88.8, 96.5 | 88.9, 96.5 |
| 31,878 of 15,000 | 66.5, 86.9 | 70.4, 96.2 | 81.3, 95.8 | 81.5, 95.9 |
| 1 km around those of 100,000 | 86.9, 94.6 | 87.0, 94.5 | 86.9, 94.3 | 86.8, 94.2 |
| China, of 183 of 1,000,000 | 117, 182 | 117, 182 | 117, 182 | 118, 182 |
| Australia, of 21 of 100,000 | 18, 21 | 17, 21 | 18, 21 | 18, 21 |
| `bench/reverse.ts`, dev-large, by population: town | 94.9, 94.3 | 98.3, 97.8 | 99.5, 99.1 | 99.7, 99.2 |
| region | 99.7, 99.7 | 99.9, 99.9 | 100.0, 100.0 | 100.0, 100.0 |
| headline | 98.2, 98.0 | 99.4, 99.2 | 99.8, 99.7 | 99.9, 99.7 |
| headline, new minus old, 95% range | -0.3 to -0.1 | -0.2 to -0.1 | -0.2 to -0.1 | -0.2 to -0.1 |
| `test/score.ts`, mean of the six groups | 92.1, 92.0 | 96.3, 96.3 | 98.0, 98.0 | 98.2, 98.3 |
| Tiny areas, country right | 88.1, 87.9 | 93.4, 93.3 | 99.3, 99.3 | 99.7, 99.7 |
| Wrong strips of country or region, new only | 0 | 0 | 0 | 0 |
| Opens in workerd, ms (median of 5) | 391, 471 | 686, 691 | 528, 551 | 951, 909 |
| Held memory in workerd, MB | 37, 36 | 49, 48 | 62, 63 | 91, 88 |

`centres.ts` prints the shares by country. "Own name" is GeoNames' main name.

**What it costs.** The benchmark calls the centre of Shijiazhuang Qiaoxi, so it counts the new answer as wrong. At 5 MB 98 of 27,401 town answers are lost and 16 won, and 79 of the 98 are answered by a circle (Tokyo for Shibuya, Havana for Centro Habana). The others are borders, since the bit costs a little more at every size. At 1 and 2 MB the circles take more from the borders, most of all the 4,600 and 3,500 for cities whose area the small maps had dropped, and there the regional test loses more rows than it wins in Europe and Latin America (at 1 MB 454 to 197 and 146 to 72). Regions move a little at borders for the same reason: at 1 MB 198 of 39,837 points lost and 135 won, at 2 MB 73 and 45, at 5 MB 4 and 3. At 10 MB it is 18 and 2, because of the dearer bit and not the circles. To give 1 MB its borders back at the price of small cities, build it with `1.13e-8` and `MIDDLE=50000 FAR=1e9`: about 72% of cities of 15,000 say their own name then, and the headline loses 0.1 and not 0.2 (measured on the first version of the rule).

## Known faults

- **Districts that GeoNames lists as cities of their own** give the city around them, as they should by the rule: Çankaya gives Ankara, the City of Westminster London. They count as misses in the table. At 5 and 10 MB 37 centres lost their own name. Of the 12 largest, ten are such districts, and two are one city that GeoNames lists twice (Zhucheng and Zhu Cheng City).
- **Hong Kong** is only at 40 to 43% of 136 places of 15,000. I didn't look into why.
- **A city with an outline of its own gets no circle**, however small the outline. A kilometre east of its centre Cairns is still Cairns City, and Toowoomba is East Toowoomba at 5 and 10 MB.
- **`confidence` in a middle** is the package's figure for towns, 0.94 to 1.00. It wasn't measured for middles.
- **10 MB** is built with a dearer bit (4e-11), as `reverse/final/NOTES.md` suggested, and is 0.6 MB smaller. It opened in 904 to 1,051 ms, the old one in 928 to 970 on the same machine, so the setting saves little. 3.3e-11 also fits, at 9,948,072 bytes on the first version of the rule.
- **1 MB opens about 80 ms later** (414 to 474 ms against 383 to 415). Probably because the region of each circle is looked up on opening, and there are 6,700 more circles. I didn't look further.
