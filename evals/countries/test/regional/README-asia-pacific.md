# The searches for China, Japan and Australia

1,666 searches in `east.jsonl`: 639 for China with Hong Kong, Macau and Taiwan, 509 for Japan, 518 for Australia. `README.md` has the row format and the commands.

To make them again, with Overture's outlines in `datasets/regions/test-overture-areas`:

```sh
python3 evals/countries/test/regional/east_areas.py   # needs datasets/regions/test-east/ to exist
node evals/countries/test/regional/east.ts            # writes datasets/regions/test-east/east.jsonl
```

`east.ts` also reads two files cut from GeoNames' full list:

```sh
D=datasets/regions/test-east
unzip -p datasets/geonames-all/allCountries.zip | awk -F'\t' '$7=="A" && $9 ~ /^(CN|JP|TW|HK|MO|AU)$/' > $D/admin.tsv
awk -F'\t' '$9 ~ /^(AU|HK|MO|TW)$/ || ($9 ~ /^(CN|JP)$/ && $8 ~ /^PPL(A|C)/)' datasets/geonames-all/populated.tsv > $D/settled.tsv
```

`datasets/regions/test-overture-areas` is a copy of `datasets/overture/areas`.

## Where the answers come from

None come from `cities500`. A builder can still use the same open sources, and then this test measures how well he read the address and not whether the source is right.

| Kind | Text | Answer | What it can't show |
|---|---|---|---|
| China: the chains, districts alone, townships | Names on Overture's outlines, which are OpenStreetMap's | Middle of the outline, or of the smaller areas in it | Whether an answer is at the seat: a county counts anywhere within its size |
| China: street address in Chinese and English | The same, with a common road name and a made-up number | Middle of the district, only for districts under 20 km in radius | Whether the street exists or where it is |
| China: pinyin and English chains | Spelled as in GeoNames' records of districts | Overture's outline of the same name | Spellings that GeoNames doesn't use. A builder who uses those records gets the spelling for nothing |
| Japan: prefecture, municipality, ward | Overture | Middle of the outline | |
| Japan: full address, with and without 〒 | The names of real blocks from Overture, with made-up numbers. The postcode is the nearest one of the same city | Middle of the block | Whether the postcode is the block's own: it can be the neighbour's |
| Japan: romaji postal address | GeoNames' postcode file (Japan Post's names) | The postcode's point, kept only if Overture has that city there | |
| Japan: romaji municipality | Overture's Latin names | Middle of the outline | |
| Australia: suburb kinds and street address | Postcode file, without post box codes | Its point, left out if Overture has the name in the same state but more than 25 km away | How often people search a place: a farm district counts as much as Bondi |
| Australia: suburb of a capital, council area | Overture | Middle of the outline | |
| Everything "by hand", kana, tones, long vowels, traditional characters, Hong Kong, Macau, Taiwan, remote communities | `east-written.txt`, written for this test | An Overture outline by name, or a point written from memory | How often people write this. Small kinds, so their ranges are wide |

Three limits to know:

- **25 km is most of Hong Kong and all of Macau**, so those two kinds show that the name was understood, not that the right quarter was found.
- **The places are drawn evenly, not by population**, so scores are lower than real traffic would give.
- `datasets/outside` has only a handful of searches for these countries (a few Australian addresses in Pelias' tests, Beijing, Shanghai and Sendai), and they aren't used. There are no logged searches here. Everything is generated or written by one person.

An area's size is the radius of a circle as large as its outline. Coastal outlines take in sea, which makes that radius too generous (Shenzhen, Dalian).

## Checks

- **The test can fail.** On the tuning half `standins/perfect.ts` gets 100% in all three groups and `standins/empty.ts` 0%. Always answering with the capital gets 11.3% for China, 10.5% for Japan and 1.1% for Australia.
- **How far the two sources agree before any filter.** GeoNames puts 84 of China's 2,790 districts, or their seats, out of reach of the outline's middle, and 18 of Japan's 1,742 municipalities. Overture puts 573 of the 16,390 Australian suburbs it knows more than 25 km from the postcode file's point. All of these were left out, so the answers are the ones both sources share.
- **After the filter**, the other source agrees on 40, 39 and 40 of 40 searches drawn at random for China, Japan and Australia. Of all it knows, 596 of 606, 490 of 501 and 463 of 468. It doesn't know 91. The generated kinds were filtered by nearly the same comparison, so this mostly checks the plumbing. It's real evidence only for the hand-written searches and the Japanese blocks.
- For Japan the second route passes all 60 romaji postal addresses without a test, because they were chosen by it, so the Japanese figures overstate it a little.
- I kept the disagreements I could read (tuning ones and those I wrote): new borders (Yuhang in Hangzhou), a wide city with two fair middles (Dalian), blocks with no postcode of their city within 5 km (Hirosaki), and names that no record spells that way.
- For all 246 searches that name a Chinese district whose seat GeoNames has, the seat counts as right.

## Baseline, tuning half

Scored at 15:13 on `10 MB combined baseline` (its `index.js` starts 268d52f8 by sha256) and `5 MB table baseline` (181c1acb, rebuilt at 15:12) as they stood on the volume. Right in %, with the 95% range.

| China | Searches | both, 10 MB | table, 5 MB |
|---|---|---|---|
| province, city and district | 25 | 0.0 (0.0 to 13.3) | 0.0 (0.0 to 13.3) |
| the same without 省, 市 and 区 | 23 | 8.7 (2.4 to 26.8) | 4.3 (0.8 to 21.0) |
| city and district | 27 | 14.8 (5.9 to 32.5) | 0.0 (0.0 to 12.5) |
| district or county alone | 21 | 28.6 (13.8 to 50.0) | 28.6 (13.8 to 50.0) |
| township or village in its county | 26 | 19.2 (8.5 to 37.9) | 0.0 (0.0 to 12.9) |
| street address in Chinese | 24 | 0.0 (0.0 to 13.8) | 0.0 (0.0 to 13.8) |
| pinyin chain | 21 | 57.1 (36.5 to 75.5) | 47.6 (28.3 to 67.6) |
| English chain | 26 | 42.3 (25.5 to 61.1) | 42.3 (25.5 to 61.1) |
| English street address | 12 | 75.0 (46.8 to 91.1) | 75.0 (46.8 to 91.1) |
| traditional characters | 14 | 28.6 (11.7 to 54.6) | 7.1 (1.3 to 31.5) |
| pinyin with tones | 13 | 100.0 (77.2 to 100.0) | 100.0 (77.2 to 100.0) |
| pinyin run together or split | 12 | 100.0 (75.7 to 100.0) | 91.7 (64.6 to 98.5) |
| English forms, by hand | 15 | 93.3 (70.2 to 98.8) | 100.0 (79.6 to 100.0) |
| English street address, by hand | 4 | 100.0 (51.0 to 100.0) | 100.0 (51.0 to 100.0) |
| profile locations, by hand | 9 | 55.6 (26.7 to 81.1) | 66.7 (35.4 to 87.9) |
| Hong Kong | 17 | 64.7 (41.3 to 82.7) | 58.8 (36.0 to 78.4) |
| Macau | 7 | 71.4 (35.9 to 91.8) | 85.7 (48.7 to 97.4) |
| Taiwan | 22 | 45.5 (26.9 to 65.3) | 36.4 (19.7 to 57.0) |
| **all** | 318 | 39.9 (34.7 to 45.4) | 34.9 (29.9 to 40.3) |
| **mean over kinds** |  | 50.3 (45.5 to 54.7) | 46.9 (42.5 to 50.8) |

| Japan | Searches | both, 10 MB | table, 5 MB |
|---|---|---|---|
| prefecture and municipality | 23 | 17.4 (7.0 to 37.1) | 4.3 (0.8 to 21.0) |
| municipality alone | 26 | 46.2 (28.8 to 64.5) | 30.8 (16.5 to 50.0) |
| city and ward | 19 | 21.1 (8.5 to 43.3) | 0.0 (0.0 to 16.8) |
| full address | 32 | 0.0 (0.0 to 10.7) | 0.0 (0.0 to 10.7) |
| 〒 and full address | 25 | 4.0 (0.7 to 19.5) | 0.0 (0.0 to 13.3) |
| romaji postal address | 33 | 90.9 (76.4 to 96.9) | 97.0 (84.7 to 99.5) |
| romaji municipality and prefecture | 28 | 92.9 (77.4 to 98.0) | 100.0 (87.9 to 100.0) |
| kana | 13 | 76.9 (49.7 to 91.8) | 69.2 (42.4 to 87.3) |
| romaji with long vowels | 12 | 75.0 (46.8 to 91.1) | 91.7 (64.6 to 98.5) |
| romaji and English, by hand | 14 | 85.7 (60.1 to 96.0) | 85.7 (60.1 to 96.0) |
| real addresses, by hand | 12 | 0.0 (0.0 to 24.3) | 0.0 (0.0 to 24.3) |
| profile locations, by hand | 10 | 70.0 (39.7 to 89.2) | 70.0 (39.7 to 89.2) |
| **all** | 247 | 46.6 (40.4 to 52.8) | 43.7 (37.7 to 50.0) |
| **mean over kinds** |  | 48.3 (43.0 to 53.5) | 45.7 (39.3 to 50.8) |

| Australia | Searches | both, 10 MB | table, 5 MB |
|---|---|---|---|
| suburb, state and postcode | 31 | 25.8 (13.7 to 43.2) | 25.8 (13.7 to 43.2) |
| suburb and state, short | 29 | 41.4 (25.5 to 59.3) | 41.4 (25.5 to 59.3) |
| suburb and state in full | 28 | 35.7 (20.7 to 54.2) | 35.7 (20.7 to 54.2) |
| suburb and country | 23 | 43.5 (25.6 to 63.2) | 43.5 (25.6 to 63.2) |
| name shared between states | 33 | 36.4 (22.2 to 53.4) | 36.4 (22.2 to 53.4) |
| street address | 23 | 26.1 (12.5 to 46.5) | 30.4 (15.6 to 50.9) |
| suburb of a capital | 21 | 85.7 (65.4 to 95.0) | 81.0 (60.0 to 92.3) |
| council area | 29 | 34.5 (19.9 to 52.7) | 31.0 (17.3 to 49.2) |
| remote communities | 27 | 55.6 (37.3 to 72.4) | 55.6 (37.3 to 72.4) |
| loosely typed, by hand | 17 | 58.8 (36.0 to 78.4) | 70.6 (46.9 to 86.7) |
| **all** | 261 | 42.5 (36.7 to 48.6) | 42.9 (37.1 to 49.0) |
| **mean over kinds** |  | 44.3 (38.7 to 50.4) | 45.1 (39.2 to 51.2) |

The combined package misses 大阪市北区梅田3-1-1 but gets "Ōsaka-shi, Kita-ku", so much of the loss in China and Japan is in reading chains of names without spaces. In Australia, 91 of the combined package's 150 misses are answers in another country, even with the state or "Australia" in the text.

The data is from GeoNames (CC BY 4.0) and Overture's divisions (OpenStreetMap contributors, ODbL). `east.jsonl` falls under the ODbL if it's ever published.
