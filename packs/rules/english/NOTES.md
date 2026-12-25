# English-speaking countries: USA, Canada, Australia, New Zealand, United Kingdom, Ireland

With the country given, **the United Kingdom passes 98% on the held half (99.9%). Canada (97.8%) and Australia (97.3%) come close, and the USA doesn't get there: 96.0%.** On the tuning half the USA had 98.5%, so some of what I added fits those rows and not others. New Zealand and Ireland have too few test searches to say: 19 and 15 held ones. Misspelt searches are far below 98% in the USA (78%).

## Scores

Mean over kinds in percent, country given, with 95% ranges. Right means within the reach that the test gives each search. "Real" are searches from other geocoders' test suites, mostly airports, asked without a state. The tuning mean of the USA has one kind more, 103 of those real searches; without it the mean would be 98.8.

| | Pack, bytes after brotli | Held, regional | Tuning, regional | Held, real, all | Held, regional with one typing slip |
|---|---|---|---|---|---|
| US | 995,720 | **96.0** (94.8 to 97.1), n 1,868 | 98.5 (97.8 to 99.0) | 93.9 (583 of 621) | 78.4 (76.2 to 80.4) |
| CA | 361,251 | **97.8** (96.2 to 99.1), n 1,171 | 98.4 (97.0 to 99.5) | 96.4 (161 of 167) | 89.4 (86.2 to 92.4) |
| AU | 223,221 | **97.3** (96.1 to 98.6), n 1,337 | 97.9 (96.8 to 98.9) | 97.2 (104 of 107) | 89.3 (87.1 to 91.3) |
| GB | 464,848 | **99.9** (99.7 to 100), n 1,178 | 100 (1,142 of 1,142) | 98.1 (51 of 52) | 97.0 (94.9 to 98.0) |
| IE | 120,678 | 11 of 11 | 8 of 8 | 3 of 4 | 11 of 11 |
| NZ | 61,310 | no such test | no such test | 19 of 19 | 17 of 19 (real) |

**The held half was scored once, at 17:03, on slightly older files.** At 17:02 the engine changed its format, and I rebuilt the packs without touching a rule. The six files that were scored are in `data/packs/english/held`. The rebuilt ones in `packs/dist` have the same tuning means, better names for postcodes, and in the USA 2,711 fewer hamlets (159,117 of 193,926). They weren't scored on the held half.

Real addresses, whose truth isn't GeoNames' (`packs/judge`, tuning half, 300 addresses and 200 towns a country, on the final files). It has no United Kingdom or Ireland, and its sealed half wasn't opened.

| | By address, within 25 km | By town | Within 10 km |
|---|---|---|---|
| US | 99.3 (97.6 to 99.8) | 98.5 | 85.0 |
| CA | 99.7 (98.1 to 99.9) | 96.0 | 87.0 |
| AU | 99.7 (98.1 to 99.9) | 99.0 | 99.7 |
| NZ | 97.0 (94.4 to 98.4) | 96.0 | 96.0 |

### By kind, held half

- **US:** nickname or short form 81.5 (66 of 81), military base or campus 86.7 (13/15), Native American community 90.5 (57/63), Spanish name 90.9 (20/22), neighbourhood and city 91.2 (104/114), state alone 92.9 (52/56), small unincorporated place 93.1 (94/101), borough or neighbourhood 93.7 (89/95), Hawaiian name 96.3 (26/27), street address with ZIP 97.5 (117/120). County, township, city and state, ZIP alone, shared name, census place, profile, misspelt by hand and address without ZIP: 98.0 to 100.
- **CA:** First Nations, Inuit and Métis communities 83.3 (30/36), small community with its province 97.8 (310/317), neighbourhood and city 98.8 (252/255). All six others 100, French names among them (180/180).
- **AU:** remote communities 89.3 (25/28), council area 94.9 (130/137), street address 96.6 (171/177), name shared between states 96.8 (152/157), suburb and country 97.1 (166/171), suburb with state and postcode 98.7 (154/156). The other four 100.
- **GB:** town and country in its own language 99.6 (230/231), street address 99.7 (287/288), all others 100. Nearly all of this truth is made from GeoNames' own places and postcodes, which the pack holds too, so it says little about what people really type.

### By where the truth comes from, held half

| | Written by hand | GeoNames or its postcode file | Overture outlines |
|---|---|---|---|
| US | 93.3 (195/209, place from postcodes), 91.3 (189/207, point from memory) | 99.1 (923/931, postcodes), 93.6 (262/280, full list), 98.8 (85/86, cities500) | none |
| CA | 93.3 (83/89) | 99.3 (445/448), 97.8 (310/317), 100 (317/317) | none |
| AU | 94.4 (51/54) | 98.2 (991/1009) | 97.4 (267/274) |

Rows written by hand score 91 to 94 in these three countries, below the rows made from GeoNames, whose places the packs hold too. That's the better guess for what people type.

### Confidence

Share of held searches with a confidence of 0.5 or more:

| | US | CA | AU | GB | NZ | IE |
|---|---|---|---|---|---|---|
| Right | 91.0 | 89.5 | 93.9 | 97.0 | 86.1 | 100 |
| Wrong | 37.7 | 27.1 | 41.8 | 32.8 | 0 of 2 | 1 of 2 |
| Place in another country | 6.8 | 3.8 | 4.1 | 4.3 | 1.9 | 0.7 |
| Not a place | 12.1 | 4.3 | 4.5 | 5.9 | 2.5 | 2.5 |

## What is still wrong most often (tuning half)

1. **Misspelt names that exist elsewhere.** "Pittsburg, Pennsylvania" gives Pittsburg in California and "Huston, TX" Huston in Idaho. The reader takes an exact name in the wrong state over a near one in the right state.
2. **Neighbourhoods with a namesake town.** "Irvington District Fremont" gives Irvington in New Jersey (0.93), "Greenmont Dayton" Dayton in Maryland (0.89).
3. **Australian councils.** "City of Greater Geraldton" gives the town's point, and the middle of a large shire is up to 90 km from GeoNames' point for it.
4. **Namesakes within New Zealand.** Karamu, Gladstone, Whirinaki, Glengarry and Waipawa exist twice, and the search names a street or nothing else. GeoNames gives the population of Waipawa to the wrong one.
5. **Addresses with a town and a postcode** get the town's point: 28 km off for Houston 77065. That's why only 85% of US addresses are within 10 km.
6. **A street line with a state only** ("518 3 street, ny") gives the state, with a confidence of 1.00.

Points 1, 2, 5 and 6 need a change in the engine. `WANTS.md` asks for the first three (its points 3, 4 and 17), all still open in the version of 17:02. The sixth I noticed too late to ask for.

**What the scores don't show.** They judge positions, not names. `named.ts` asks bare postcodes: the name shown is one that the postcode file gives for 98.7% (US), 98.4 (CA), 98.6 (AU), 99.8 (NZ), 96.0 (GB) and 97.8 (IE). It also found that 246 of 3,002 British codes alone ("MK1", "BT1", "UB1") went to Milton Keynes, Bath or the whole country, because GeoNames has two-letter names for those. That's fixed.

**Puerto Rico isn't in the US pack.** "San Juan, PR" with `country: "US"` gives San Juan in Texas (0.59), and "00901" a place in New York. It has a pack of its own, `packs/dist/PR.bin`, so whoever joins the packs has to ask both.

## What no pack could get right

- **A bare name with a larger namesake.** "Rochester", "Columbia", "Richmond", "Concord", "Peoria", "Pasadena" and "Las Vegas" stand in the real searches for the smaller city, or for one of several alike. The right one is in the first five for 99% of real US searches.
- **The same name twice in one state or province:** Mountain View and Waterloo (NSW), Westcourt and Windermere (QLD), Ridgewood and Billings (ON), Saint-Zénon and Saint-Léon-le-Grand (QC).
- **Places that GeoNames lacks:** Toomelah (NSW), Mittimatalik as a name for Pond Inlet, some neighbourhoods and suburbs of New Zealand.
- **A slip in the state or the ZIP.** About one slip in twelve changes one of these, and what's left is another valid search.
- **British and Canadian postcodes** are known by their first half only, so they're as exact as that district.

## What the packs hold

All areas and postcodes, and all settlements except in the USA, where 34,809 hamlets don't fit. These are departures from the order fixed in `PLAN.md`:

- **Added:** reserves, localities, regions, inhabited or well-known islands, national parks, and airports with an IATA code, all from GeoNames.
- **Left out:** wards, precincts and second copies of areas. In the USA also the second record of a name within 10 km, and most other names of large towns. Places of the postcode file, if GeoNames has the settlement.
- **Order in the USA:** a hamlet with a post office of its name counts as 300 inhabitants (in New Zealand too). The rest follow by the bytes they cost, not by GeoNames id.
- **Weights:** a US town known in many languages counts up to three times its population, which puts Hollywood in California first. Counties and councils count a thirtieth, so that "Durham" is the town.

Nothing comes from Overture's addresses. The nicknames, abbreviations, county names and councils of the Australian capitals in `words.ts` are written from general knowledge while looking at misses of the tuning half, never the held half.

## Commands

```sh
cloud/run cpu=8 memory=32 minutes=12 note=english -- 'bash packs/rules/english/run.sh "US CA AU NZ GB IE" next'   # build into data/packs/english/next, score the tuning half
cloud/run cpu=8 memory=32 minutes=8 note=english -- 'bash packs/rules/english/judge.sh next'                     # real addresses, tuning half
cloud/run cpu=2 memory=16 minutes=6 note=english -- 'PACKS=packs/dist node --max-old-space-size=8000 packs/rules/english/named.ts'
cloud/run cpu=8 memory=32 minutes=8 note=english -- 'node packs/rules/english/score.ts packs/dist US --held'     # held half, totals only: done once
cloud/run cpu=2 memory=8 minutes=3 note=english -- 'PACKS=packs/dist node packs/rules/english/why.ts "US:Custer MT"'
```

`extract.sh` cuts the countries' records out of GeoNames, and `reach.ts` lists tuning searches whose place isn't there under that name.
