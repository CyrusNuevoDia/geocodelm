# Canada, Latin America and Europe

3,567 searches in `west.jsonl`: Canada 638, Latin America and the Caribbean 1,151, Europe 1,778 in 41 countries. 1,748 are for tuning and 1,819 are held.

```sh
node evals/countries/test/regional/score.ts models/world/ribbon-2mb --group=canada          # or latin-america, europe; --misses lists the tuning half
node --max-old-space-size=10000 evals/countries/test/regional/west-make.ts            # writes datasets/regions/west/west.jsonl, copy it here
node --max-old-space-size=6000 evals/countries/test/regional/west-check.ts            # 40 truths by another route
```

**Don't open `west.jsonl` or `west-written.txt` if you build packages.** Both hold searches from the held half.

## How the searches were made

- **Written by hand** (`west-written.txt`): the search, and the name of the place it means. No coordinate was typed. The generator looks the place up in the postcode file and in GeoNames, and leaves the search out if the lists disagree, unless the GeoNames place is a city of 50,000 or more. Four were left out.
- **Generated** (`west-make.ts`): real place names from the postcode file, put into the forms each country uses. Streets and house numbers are invented, and so is the second half of Canadian, British and Dutch postcodes. Places are drawn in the order of a hash, with a cap per country.

A place is used only if its name is the only one in the region the search names, checked against the postcode file and GeoNames' 5.2 million settlements. Where no region is named, it has to be the only one in the country. Searches with a postcode or a street skip that check in Europe. So the test is easier than life where one region has several villages of a name.

"Town" means cities500 has that name within 25 km, and "village" means it doesn't.

## Where the truth comes from

| Source in the file | Rows | What it means |
|---|---|---|
| postcodes, own coordinates | 396 | Independent of GeoNames' settlements |
| postcodes, estimated | 153 | Brazil. Kept only within 12 km of a GeoNames settlement of that name |
| postcodes, matched to GeoNames | 1,490 | The postal list says the place exists, but GeoNames says where. A wrong position there would go unnoticed |
| postcodes, matched or own coordinates | 319 | Canada, either of the two above |
| written by hand, place from postcodes | 464 | Mostly large, well-known places |
| written by hand, place from GeoNames | 515 | The same, but not independent of the packages' places |
| GeoNames' full list | 230 | Not independent. Small Canadian communities, Greek villages, and villages in Venezuela, Bolivia, El Salvador, Nicaragua and Cuba, which have no postcode list |

What the postcode file's accuracy codes mean is believed, not looked up: 2 estimated, 4 matched to GeoNames, 5 and 6 own coordinates.

## What each kind can't show

- **Neighbourhoods:** in the hand-written rows the truth is the city's centre, and everywhere the city is close enough to count, so finding the city is enough. It doesn't show whether a package knows the neighbourhood.
- **Village kinds:** a package that only reads the district often lands within 25 km, and gets the point.
- **Kinds from GeoNames' full list:** a package that takes its villages from that list has an advantage here that it won't have on real searches.
- **Exonyms, double names, abbreviations, profiles:** chosen by one person, so they show what that person thought of. Large cities are over-represented.
- **Street addresses and postcodes:** one address form per country, with a common street name.
- **First Nations and Inuit communities:** a few truths are the nearest listed town (Akwesasne at Cornwall, Elsipogtog at Rexton, Kanehsatà:ke at Oka, Kitimaat Village at Kitimat).
- **Mexican localities:** "Col." is also put before some rural places that aren't colonias.
- **The ranges** by kind treat searches as independent, but many hand-written ones share a city, so they're too narrow there. The mean over kinds resamples by place.
- **The two halves** are split by place. Suba and Usaquén in Bogotá appear both by hand, at the city's centre, and generated, at their own point, so they may fall in both halves.
- **Missing:** searches that name only a province, state or region, and real searches from `datasets/outside`, because builders have already tuned on that half and the other is sealed. Bosnia, Montenegro and Kosovo have at most three searches.

Rows per country are few. Read the country lines as hints and the kinds as results. The Brazilian neighbourhood kind has 7 tuning searches.

## Checks, 15:12 on 2026-12-24

- A perfect answerer scores 100% in all three groups and an empty one 0%. Always answering the capital scores 1.5, 7.2 and 1.8 (mean over kinds). That stand-in knows only 12 capitals of these countries, so the last two are a little low.
- 40 truths, two at most from each kind, were read against the nearest town of 3,000 or more in cities500. The country fits in all 40 and the region in 37. The other three lie near a border or far from any town (Cambridge Bay in Nunavut, Hazell in Alberta, Corralillo in Cartago), and looked right on reading. This finds a wrong namesake, not a position that's 15 km off. It's a weak check for the 28 or so whose coordinates came from GeoNames too.
- An earlier round found a Chilean municipality (Quinchao) whose point lay 41 km from the nearest town, so Chile and Colombia now follow Brazil's 12 km rule.
- 26 of the 3,567 have their nearest town in another country. In the tuning half these were places in thin country or near a border, up to 74 km from the foreign town, and none looked wrong.

## Baseline, tuning half, before any regional work

| Mean over kinds (95% range) | Canada (304) | Latin America (560) | Europe (884) |
|---|---|---|---|
| 10 MB combined baseline | 73.8 (69.4 to 78.0) | 65.4 (61.0 to 70.4) | 62.5 (59.7 to 65.3) |
| 5 MB table baseline (index.js 181c1acb) | 72.5 (67.6 to 77.0) | 72.4 (68.5 to 76.6) | 61.2 (58.5 to 63.7) |

Weakest in 10 MB combined baseline: Greek villages 0 of 22, small Canadian communities 2 of 54, Cyrillic with its region 9 of 48, European villages 31 of 141, postcode and town 32 of 98, Latin American villages 25 of 80, First Nations and Inuit communities 15 of 28. Both packages answer nearly everything, so a miss is usually a confident answer on another continent.
