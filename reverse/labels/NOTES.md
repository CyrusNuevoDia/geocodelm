# Reverse benchmark: labels, points and scorer

What each point on land should be called, according to Overture's area outlines and GeoNames' place names.

## Rebuild

```sh
uv run --offline --no-project --with pyarrow --with numpy python reverse/labels/prepare.py   # areas and index, about 2.5 min
uv run --offline --no-project --with numpy python reverse/labels/sample.py                   # dev.jsonl and held.jsonl, about 30 s
shasum -c bench/reverse.sha256
node bench/reverse.ts contenders/floor dev [--misses]
```

## Label your own points

`labels.py` needs numpy and clang only, so it also runs in the torch environment. It labels about 5 million points a second on 4 threads and finds border distances for about 0.3 million a second. Loading takes about 6 s, or 9 s with borders, and 3 GB of memory.

```python
sys.path.insert(0, "reverse/labels")
from labels import Labels, TOWN, RURAL, UNMAPPED, NOWHERE
truth = Labels()
answer = truth.label(lat, lng)              # country, region, town (row numbers or -1) and kind
truth.towns[answer["town"][i]]              # name, names, place, accepted, home_region, lat, lng, population, km2
town_km, region_km = truth.borders(lat, lng)  # capped at 25 km
```

`country` in a row is Overture's code, such as XW for the West Bank. `accepted[0]` is the ISO code to answer with. `home_region` is a row in `truth.regions`.

RURAL doesn't always mean "answer null": it includes a few built-up spots in cities whose area didn't match, and naming any town within 10 km is also right.

Use `label()`, not the outlines alone: it also applies the "unnamed county" rule below. `truth.town_layer.containing(lat, lng, most=4)` lists every nested town area, smallest first.

## Files in data/reverse

- `towns.parquet`: 134,347 town areas, smallest first, in the order of `truth.towns`. `names` holds every accepted name, `place` is the GeoNames id, `home_region` is a row in `truth.regions`.
- `regions.parquet`: 272 countries and dependencies, then 3,931 regions, each smallest first.
- `unnamed.parquet`: 761 Chinese counties and cities with no GeoNames place of their name.
- `dev.jsonl`, `held.jsonl`: 4,000 points each.
- `index/`: what `labels.py` loads. `countries.json` has the coverage of each country (`places_covered` of `places`, `people_covered` of `people`) and whether it counts as mapped.

Outlines are `points` and `rings` as in `reverse/train/fetch_areas.py`.

## Rules

- **Country**: the polygon that contains the point. Overture has its own codes for disputed land. Those map to the ISO codes claimed there, and any of them counts (`ACCEPTED` in `prepare.py`). Points in Western Sahara accept MA and EH.
- **Region**: the Overture name, or the GeoNames region that has half its places inside it, or that covers a fifth of its places. Where region polygons overlap, any of them counts. Points in no region polygon aren't scored on region.
- **Town**: the smallest locality, localadmin or county that contains the point and has the name of a GeoNames place inside it. If several places match, the most populous wins.
- **Rural**: no town area, in a country where at least 70% of places with 1,000 or more people stand inside a town area. That covers 120 countries and territories with 75% of GeoNames' population. **Unmapped** is the rest, and is scored on country and region only.
- **Rural answers** are right when the city is null, or when it names a place within 10 km or a town area whose border is within 10 km. A null answer is always wrong.

Five additions to the brief's town rule, because the plain rule gave wrong answers for places many people live in:

1. A name also matches without its word for "town" (江油市 as 江油, "Stockholms kommun" as Stockholm), but only when the whole name finds nothing.
2. A county can match a section of a town (`PPLX`). Without this Shibuya had no answer.
3. A region counts as a town when no smaller area has its name and the city holds most of it. Without this Berlin, Seoul, Hanoi, Kyiv and Jakarta had no answer.
4. A county with more than 20 other towns inside is a province, and doesn't stand for its capital if the capital has an area of its own (Toledo, Turin). This drops 165.
5. A point in a Chinese county that has no known name is unmapped, not in the prefecture city around it.

## Points

1,600 by town population (uniform in the town's smallest area with room for its people, at most 40,000 per km2), 1,200 by land area, 600 within 1 km of a town border and 600 within 5 km of a region or country border. Border points are drawn by border length. Coasts aren't borders, and neither is a line with the same answer on both sides. Antarctica is left out. Coordinates have 5 decimals, and labels are for the rounded point.

## Known limits

- Town accuracy says nothing about places without an area. About 19% of GeoNames' population lives outside every town area, most of all in Pakistan, India, Vietnam, Iran, Nigeria and Bangladesh. No population-weighted point falls there.
- Some Chinese prefecture cities and Indian districts are large: 12% of population-weighted dev points are in areas over 4,000 km2, where the name is right on paper but the city can be 50 km away.
- Outlines are snapped to about 55 m, so answers within that distance of a border are noise.
- A town name is accepted wherever it is, so a same-named town elsewhere counts for town. "All three right" catches that across regions.

- Country and region accuracy by population leaves those same places out.

## Checks run

- Oracle 100% on every line, empty package 0%: `node bench/reverse.ts reverse/labels/checks/oracle` and `.../empty`. The oracle holds a copy of `dev.jsonl`, so copy it again if the points change.
- 500 dev points per layer, compared with a brute-force containment test in numpy: no disagreements.
- 24 known points by hand. Dresden, Shibuya, Hanoi, Maseru, Singapore and Simferopol are right. Times Square is Manhattan, and New York City counts too. The Vatican is VA with no region or town. The Sahara at 23.5, 3.0 is rural Algeria.
- Running `sample.py` twice gives the same files.
- `contenders/floor` on dev: headline 79.6 (country 99.5, region 95.0, town 44.3).
- The held file was only generated. Nothing has been scored on it.

## Tried and dropped

- Dropping every county whose town had a smaller area of its own removed 4,071 areas, including whole municipalities in Romania, Croatia and Mexico. Dropping only provinces removes 165.
- Calling a country mapped only when 80% of its places have their own area covered 19% of population. Counting places that stand inside any town area, at 85%, covered 52% and left out the US and Canada. Hence 70%.
- Leaving out every `PPLX` place, as first specified, made Shibuya rural.
- Sampling each town's smallest area put all of New York's 8.8 million people in Manhattan and all of Sydney's in its 26 km2 centre.

## Next

- Match district names in Pakistan, Bangladesh, Iran and Saudi Arabia by dropping their word for "district", then check by hand that the result is a town.
- Split the score by country, to see where a package is weak.
