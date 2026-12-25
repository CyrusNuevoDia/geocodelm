# The final reverse packages

`reverse/table` with four faults mended: wrong strips, tiny countries given to their neighbours, empty countryside in the countries the owner asked for, and region names that the forward packages spell differently. How the map is made and coded is in `reverse/table/NOTES.md`. This file says only what differs.

## Rebuild

```sh
cloud/run cpu=32 memory=128 minutes=40 note=reverse-final -- reverse/final/build/all.sh     # everything
cloud/run cpu=32 memory=128 minutes=15 note=reverse-final -- reverse/final/build/sizes.sh   # the four packages from what all.sh left in work
cloud/run cpu=16 memory=64 minutes=12 note=reverse-final -- bash reverse/final/build/judge.sh reverse/final/1mb data/regions/final/old/1mb
```

`data/regions/final/old` on the volume holds the `reverse/table` packages of 24 December, the "old" of every table here.

## Answer

`reverse(lat, lng)` gives what it did before, and `match`, which says what `name` is:

- `inside`: the town, municipality or district whose area holds the point. `city` is the same name.
- `near`: the closest town of the same country, within 30 km. `city` is null. Take it as a direction, not an address: it is seldom the municipality the point is in.
- `region`: the region or country, where no town is that close. `city` is null.

A city known only by a circle (Karachi) says `inside` within it, with a `confidence` of 0.5.

## What changed

**Strips.** Simplified borders can cross each other, and then the last border met on the way to a point isn't always the innermost. The reader now counts: +1 for the label a border leads into and -1 for the one it leads out of, from the corner of the cell to the point. The label with the highest count wins, so the answer depends on the point and not on the path. Paths run half a unit off the lattice, where no vertex can be. A few strips were not the reader's: gaps 1 km wide and 100 km long between two outlines, which `plan.cpp` gave to a third town that touched their end. They now go to one of their long sides. And where the writer could only draw a ragged coast finely or not at all, the 1 MB planner left out all of northern Quebec's Hudson Bay shore but a sliver. `fit` now also tries long borders with coarser points.

`test/strips.ts` still doesn't print 0. All that it lists at town level are municipalities added here that really are rectangles, such as Saskatchewan's. It knows only the benchmark's towns and calls those places rural. `build/strips.py` runs it and then holds each strip against Overture's own outline of the place named.

**Tiny areas.** A country under 1,000 km2 is worth `SMALL` in all, however few live there. Connected land under 3,000 km2 with a settlement on it is worth `ISLAND`, or `EXCLAVE` if it borders another country. Before, an islet's worth was its share of its town's area, and the planner dropped it.

**Coverage.** `build/areas.py` adds the Overture areas that `reverse/labels` left out because cities500 has no place of their name, in the 62 countries of `test/countries.ts`. They are named after a settlement inside with the same name, else after GeoNames' administrative area. `MUNICIPALITY` says where the municipality answers and not the hamlet or ward. A town of the benchmark always wins over an added area. `EXTRA` is what a person there counts next to one in a town, and `NAMED` what naming the area right is worth next to naming a town.

**Names.** Towns already had GeoNames' main name, as forward has. An added area is called by its largest city if it bears that city's name in some spelling (Göteborgs stad is Gothenburg, Reykjavíkurborg is Reykjavík), and so is the suburb that holds the middle of a city no outline is named after. `areas.py` prints them all. Regions now have GeoNames' name too, where it means that region alone (Vichada Department, not Vichada).

**Holes.** An empty municipality on a ragged coast costs more bits than it's worth, and calling it sea is cheapest. One after the other, at 1 MB, all the Scottish Highlands had become sea, and the benchmark didn't notice. `DRY` now forbids that for land over 30 km2 that touches other land, and for islands over 300 km2. `build/holes.mjs` measures land called sea against the 10 MB package: 337,000 km2 at 1 MB and 299,000 at 2 MB, against 1,256,000 and 731,000 in the old packages. The largest piece left is 2,000 km2.

## Scores

24 December, `build/judge.sh` on the shipped packages. Old, then new. Nothing here has seen the held rows.

| | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| KB (1,000 bytes) | 995, 995 | 1996, 1996 | 4983, 4968 | 9209, 9976 |
| `bench/reverse.ts`, dev-large, by population: country | 99.9, 100.0 | 99.9, 100.0 | 99.9, 100.0 | 100.0, 100.0 |
| region | 99.6, 99.7 | 99.7, 99.9 | 99.8, 100.0 | 99.9, 100.0 |
| town | 94.4, 94.9 | 97.7, 98.3 | 99.0, 99.5 | 99.3, 99.7 |
| headline | 97.9, 98.2 | 99.1, 99.4 | 99.6, 99.8 | 99.7, 99.9 |
| headline, new minus old, 95% range | 0.2 to 0.4 | 0.2 to 0.3 | 0.2 to 0.3 | 0.1 to 0.2 |
| `test/score.ts`, mean of the six groups | 89.6, 92.1 | 92.9, 96.3 | 93.6, 98.0 | 94.1, 98.2 |
| China | 92.7, 95.8 | 93.7, 96.4 | 93.9, 96.9 | 93.8, 97.0 |
| Japan | 92.7, 93.4 | 96.2, 96.7 | 97.1, 98.8 | 98.0, 98.9 |
| Australia | 86.4, 88.6 | 88.5, 95.1 | 87.3, 97.0 | 87.9, 97.3 |
| Canada | 89.4, 92.3 | 91.2, 96.5 | 91.7, 97.7 | 92.2, 98.1 |
| Latin America | 91.5, 94.3 | 95.0, 97.3 | 96.2, 98.6 | 96.6, 98.7 |
| Europe | 85.0, 88.1 | 92.6, 96.0 | 95.6, 99.0 | 96.2, 99.4 |
| Tiny areas, country right | 54.5, 88.1 | 74.1, 93.4 | 92.7, 99.3 | 98.2, 99.7 |
| Wrong strips of country or region, new only | 0 | 0 | 0 | 0 |
| Town strips that `test/strips.ts` lists, new only | 19 | 81 | 104 | 105 |
| of those, wrong by Overture's outline | 2 | 0 | 0 | 0 |
| Opens in workerd, ms (median of 5) | 382, 402 | 682, 724 | 508, 529 | 804, 986 |
| Held memory in workerd, MB | 36, 37 | 48, 49 | 58, 62 | 80, 91 |

Row by row, every group is better at every size. The closest are Japan at 1 MB (37 better, 21 worse, p = 0.048) and at 2 MB (29 and 14, p = 0.03). The two wrong strips at 1 MB are coasts of Ushuaia and Monte Hermoso, drawn too coarsely. The test's author counted 210, 157, 212 and 240 strips in the old packages, which I didn't repeat. Startup and round trip at 1 and 2 MB were measured on the build just before islands over 300 km2 were kept.

**Round trip.** `build/roundtrip.ts` asks `forward/both/10mb` for the name just given, and counts it if the answer's centre is within 25 km.

| Asked with name, region and country | 1 MB | 2 MB | 5 MB | 10 MB |
|---|---|---|---|---|
| Where people live | 99.2 | 99.2 | 99.2 | 99.2 |
| Areas of the regional test | 95.0 | 94.1 | 93.0 | 92.7 |
| Its villages and postcodes | 94.5 | 92.5 | 90.2 | 89.3 |
| Where people live, name alone | 91.1 | 90.9 | 90.7 | 90.7 |

The old 1 MB package has 98.1, 97.7 and 98.4 in the first three rows. The regional ones fell because forward doesn't know many of the municipalities added here (Highland, Aberdeenshire, Barkly). `data/regions/final/areas.json` on the volume lists them all with their GeoNames ids.

## Known faults

- **A municipality can hide its city.** At the centres of the 31,878 places with 15,000 people or more, the city's own name comes back slightly less often than before at 5 and 10 MB, because an added area answers instead: Wirral for Birkenhead, Kirklees for Huddersfield, Parramatta Park for Cairns. At 1 and 2 MB it comes back more often. A circle around such cities that wins over an added area would mend it, and needs a flag in the file.
- **The bench's "rural" column falls** from about 99 to between 72 and 75. It counts any named municipality as wrong unless its town is within 10 km. That is the coverage asked for, and no headline column.
- **10 MB opens in about a second.** 0.96 to 1.08 s in workerd in three runs, against 0.80 s for the old one, which is 0.8 MB smaller. Raise its cost of a bit in `sizes.sh` to about 4e-11 if that is too slow.
- **Some points at the Vatican's border** still give Rome (2 of the test's 3 at 1 and 2 MB, 1 of 3 above), and Baarle-Hertog and Jungholz give the neighbour at 1 and 2 MB. Valletta gives a neighbouring town (`near`) up to 5 MB.
- **`near` is seldom the municipality the point is in**: 3 to 27% of the time where the test's lists know better, measured on an earlier build of the day.
