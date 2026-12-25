# China, Japan, Taiwan, Hong Kong, Macau and South Korea

All six packs fit in 1,000,000 bytes. With the country given, **Japan is over 98% and China isn't**: 99.4% (98.8 to 99.7) and 97.1% (96.0 to 97.8) on held searches of the large test. Taiwan (15 of 15), Hong Kong (20 of 21) and Macau (5 of 5) have too few held searches to say, and Korea only has a test that I wrote. Misspelt searches (71 to 100%) and airports, sights and stations (77 to 100%) are below 98% in most countries.

Townships and villages are 28 of China's 40 misses on tuning searches, and GeoNames lacks 13 of those 28.

## Scores, country given

Right means within 25 km, or within the area's size. "Tuning" is what the rules were made on. "Held" was scored once, at 16:54, totals only. The packs were built again at 16:58 after a clean-up. They hold the same places, compared byte for byte except for the header, and all tuning scores are the same. **At 17:03 the reader changed once more**, in how it finds postcodes. The pack files and the tuning scores didn't change, and the held half was not scored again. Ranges are 95%.

| | China | Japan | Taiwan | Hong Kong | Macau | Korea |
|---|---|---|---|---|---|---|
| Bytes after brotli | 995,888 | 426,575 | 99,459 | 29,935 | 3,550 | 268,013 |
| **Real addresses** (`packs/judge`), by address | no test | 100 (98.7 to 100) | 100 (98.7 to 100) | 100 (98.7 to 100) | no test | no test |
| Real addresses, by town | | 99.0, 200 searches | 100, 33 searches | | | |
| **Large test** (`packs/test`), tuning | 97.0 (96.0 to 97.8) | 99.7 (99.3 to 99.9) | | | | |
| Large test, **held** | **97.1 (96.0 to 97.8)** | **99.4 (98.8 to 99.7)** | | | | |
| Regional test, tuning | 98.9 (96.8 to 99.6) | 100 (98.5 to 100) | 22 of 22 | 17 of 17 | 7 of 7 | 51 of 51 |
| Regional test, **held** | **96.4 (93.6 to 98.0)** | **99.2 (97.3 to 99.8)** | **15 of 15** | **20 of 21** | **5 of 5** | **51 of 51** |
| `bench/outside.ts`, tuning | 74.1, 58 airports | 93.8 (91.0 to 95.7) | 10 of 10 | | 1 of 1 | 13 of 13 |
| `bench/outside.ts`, held | 76.7 (66.8 to 84.4) | 92.7 (89.7 to 94.9) | 10 of 10 | 2 of 2 | | 20 of 21 |
| Misspelt, tuning | 88.4 (85.5 to 90.8) | 88.3 (85.1 to 90.8) | 43 of 44 | 25 of 34 | 10 of 14 | 91.2 (84.1 to 95.3) |
| Misspelt, held | 86.1 (83.0 to 88.7) | 88.4 (85.3 to 90.8) | 28 of 30 | 30 of 42 | 10 of 10 | 82.4 (73.8 to 88.5) |

- **The regional and large tests are mostly the same kind of search.** The large one contains the regional rows, so don't add them up. Their places come from GeoNames, like the packs.
- **The judge's tuning half was read for misses while the rules were made.** Its sealed half is for `attack`.
- **Korea's test is mine:** 102 searches written from memory before scoring any (`test/korea.txt`, even lines for tuning). I also wrote the rules and a short list of Seoul's neighbourhoods, some of which are in the test. Take its 100% as "nothing is broken".

By kind, large test, tuning half:

| China | | Japan | |
|---|---|---|---|
| Province, city and district | 99.3 (96.0 to 99.9) | Prefecture and municipality | 99.5 (97.1 to 99.9) |
| The same without 省, 市, 区 | 99.2 (95.8 to 99.9) | Municipality alone | 100 (97.7 to 100) |
| City and district | 97.9 (94.1 to 99.3) | City and ward | 100 (95.2 to 100) |
| District or county alone | 100 (97.3 to 100) | Full address | 100 (97.7 to 100) |
| **Township or village in its county** | **85.8 (80.2 to 90.0)** | 〒 and full address | 100 (97.5 to 100) |
| Street address in Chinese | 98.6 (94.9 to 99.6) | Postal address in romaji | 99.5 (97.2 to 99.9) |
| Pinyin chain | 100 (97.4 to 100) | Municipality and prefecture in romaji | 99.4 (96.9 to 99.9) |
| English chain | 98.6 (95.0 to 99.6) | Kana, long vowels, by hand | 61 of 61 |
| English street address | 98.2 (93.6 to 99.5) | | |
| Traditional, tones, run together, by hand | 66 of 67 | | |

By source: China, Overture outline 97.0 (96.0 to 97.8), from memory 5 of 5. Japan, Overture outline 99.8 (99.3 to 99.9), postcode file 99.5 (97.2 to 99.9).

**Misspelt** means one letter or character dropped, doubled, swapped or replaced (`bench/noise.ts`). In Latin letters it's 95.3 for China and 96.6 for Japan. In their own script it's 84.7 and 83.5.

**Text that is no place in the country** gets over 0.5 confidence for 0.1 to 2.9% of other countries' searches and 0 to 1.6% of blanks (held halves). Right answers have a median confidence of 0.88 to 0.99. Two weak points: a neighbour's address often does well (大阪府大阪市北区 in China's pack, 0.9), so the router has to decide there, and between 0.1 and 0.7 the number is too modest: answers at 0.4 are right 8 times in 10.

## What is still wrong most often

1. **Chinese townships and villages.** 28 of 40 misses on the large tuning test. For 13, GeoNames has nothing of that name within 25 km (`try/missing.ts`), so the answer is mostly the seat of the county, 25 to 65 km away. The other 15 are in GeoNames but were cut, are filed under another county, or lost to a namesake.
2. **Airports and sights named after something small.** "Yiwu Airport" gives Yiwu in Xinjiang. In Japan "Hanaokayama Kumamoto" gives a village, not the city. The right answer is among the first five for 88% (China) and 99.8% (Japan).
3. **Two places with one name where only size decides.** 宜良 and 彝良 are both "Yiliang County, Yunnan", 三郷 and 美里 both "misato saitama".

## What no pack could get right

- **A two-character name that lost a character.** 大县, 临区 and 东 don't say which place they were.
- **Rows that look wrong to me.** 5 of China's 40 misses: 枣庄市中 has a point in Jinan, 沧州新华区 one in Shijiazhuang, and 佳木斯向阳区 (twice) one in Hegang. "Zhuhai, Guangdong, PRC" is 26 km from its point, which lies outside the city.
- **Places that GeoNames doesn't have or puts elsewhere**, unless another source is allowed.

## What is in a pack

- **China was cut to fit:** 15,289 areas, 2,349 postcodes and 166,266 of 892,666 settlements, in the order fixed in PLAN.md. One reading of that order is mine: a settlement named 镇 or 乡 counts as a seat. The other five packs hold everything, and Taiwan has no postcodes because the file has none.
- **Taken from memory** (`build/extra.ts`), because GeoNames lacks them: about 100 Chinese districts and cities renamed since 2012, names of Hong Kong's districts, 20 Korean neighbourhoods, and about 100 places that travellers visit. Positions are good to about 10 km, and nobody has checked them against a map. **About 30 of the Chinese names were added right after I had read tuning misses, and some of those misses prompted them** (阿拉山口, 图木舒克). They are real places, but this comes close to fitting the test. 10 of the 1,348 large-test tuning searches contain one of these names in characters (`try/added.ts`); searches in pinyin weren't counted. Even if all 10 are right only because of the list, China is at 97.0% without them.
- **Villages people visit:** before that last list the packs found 65 of 107 (`test/visited.txt`): China 24 of 40, Japan 22 of 40, Taiwan 13 of 16, Korea 6 of 11. Now it's 94, but the list was written from the misses, so that number proves nothing about others.
- **Numbers** (`try/numbers.ts`): 18 of 21 phone numbers, dates and order numbers get at most 0.3. The other three (100000, 123456 and 1000001, each alone) look exactly like postcodes and get about 0.99. A code beside words that name no place gets at most 0.3. A Japanese code with a space in the middle (150 0001) isn't read. A Chinese code that the file lacks goes to its nearest neighbour with the same first four or three digits.
- **Positions of areas** are the seat's when GeoNames links one. 21 areas had their point in another part of the country (Suginami was 81 km off) and now sit in the middle of their towns or postcodes.
- **Postcodes:** 35 of 37 that I know by heart are right. China's file has poor positions, so its codes go by prefecture and name. 830000 (Ürümqi) is 50 km off.

## How it works

`packs/engine` opens these packs: they start with `ASIA`, and `open.ts` reads them.

- **No spaces needed.** Every name found anywhere in the text is a candidate. Areas above it that are named too add to its score, and an area that contradicts it takes away. `SIGNS` in `read.ts` holds the weights, set by `try/tune.ts`.
- **Names are stored once.** Pinyin comes from a table of characters, Korean Latin letters from Hangul, Wade-Giles from pinyin, and kana matches stored romaji. Traditional and Japanese characters are turned into simplified ones.
- **The kind of area is matched apart**, so 即墨, 即墨市 and 即墨区 are one place, but in Japan 士別市 isn't 標津郡.
- **Confidence** (fitted before the 0.3 limit for lone codes) is a logistic fit on tuning searches and non-places (`try/fit.ts`), the same for all six packs.
- **Cost:** the reader is about 14.6 KB after brotli, not minified (measured before the last change), on top of the engine. China opened in 0.3 to 0.6 s and Japan in 0.2 to 0.3 s on cloud CPUs. A search takes 0.8 ms at the median and 6.5 ms at 95%. The first misspelt search in a Chinese pack takes 0.1 to 0.2 s, because it builds a list. Not measured in a Worker, and I have no reliable number for memory.

## Commands

```sh
cloud/run cpu=8 memory=32 note=asia -- 'packs/rules/asia/build/all.sh out=packs/dist most=166266'         # build
cloud/run cpu=4 memory=16 note=asia -- 'node packs/rules/asia/score.ts packs=packs/dist --misses'       # all tests but the next two
cloud/run cpu=2 memory=8 note=asia -- 'PACKS=packs/dist node packs/test/score.ts packs/rules/asia/judge.ts --country=CN --given --misses'
cloud/run cpu=2 memory=8 note=asia -- 'PACKS=packs/dist node packs/judge/score.ts packs/rules/asia/judge.ts --country=JP --given --misses'
```

The final files' sha256 begin with 52e12d76 (CN), db6b9f64 (JP), b222a739 (TW), 34f93bbc (HK), b8e3dfa7 (MO) and 64d29f39 (KR).

`try/survey.py` first cuts our countries out of GeoNames into `data/packs/asia`.
