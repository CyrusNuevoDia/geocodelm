# Packs of the 46 European countries

With the country given, the packs answer 99.6% of the regional test and 96.7% of real searches correctly on the held half, and each is under 1,000,000 bytes. The 98% holds for ordinary searches of a town with its region, postcode or street in nearly every country. It doesn't hold for real French and German searches (97 and 96), for addresses in Serbia and Estonia (95.7 and 95.3), for Cyrillic searches of small villages in Russia (about 90), or once a word is misspelt (94.5 on the regional test, 91.5 on real searches).

The packs are in `models/countries/dist/<ISO>.bin`: 46 files, 9,631,227 bytes together, built at 17:06 on 24 December with the engine as it was at 17:02. The held half was scored once, at 17:08, after the last change. Britain and Ireland belong to `english`, Spain and Portugal to `latin`.

## By country

Percent right with its 95% range, then the number of searches. "Right" is a first answer within 25 km, or within the reach a row gives. Real addresses are 300 of each country from `evals/countries/judge`, tuning half, where a row that has no postcode or region counts as well. "Address by town" is the same with every town counting once.

| Country | Pack, bytes | Settlements | Regional | Regional, held | Real searches | Real searches, held | Real addresses | Address by town |
|---|---|---|---|---|---|---|---|---|
| FR | 998,279 | 82,014 | 99.7 (99.1-99.9), 1201 | 100.0 (99.7-100.0), 1254 | 97.2 (96.6-97.6), 4547 | 96.9 (96.3-97.4), 4527 | 99.3 (97.6-99.8) | 100.0 |
| RU | 996,383 | 147,398 of 207,120 | 82.6 (62.9-93.0), 23 | 94.1 (73.0-99.0), 17 | 86.5 (78.2-91.9), 96 | 91.2 (84.6-95.2), 114 | - | - |
| DE | 993,663 | 91,760 | 99.9 (99.5-100.0), 1230 | 99.8 (99.4-100.0), 1248 | 94.3 (91.3-96.3), 349 | 95.7 (93.1-97.3), 373 | 99.0 (97.1-99.7) | 97.5 |
| IT | 684,747 | 66,257 | 99.5 (98.8-99.8), 1118 | 99.5 (98.8-99.7), 1091 | 98.8 (93.4-99.8), 82 | 98.8 (93.4-99.8), 82 | 100.0 (98.7-100.0) | 99.5 |
| TR | 598,935 | 58,716 | - | - | 97.5 (87.1-99.6), 40 | 96.2 (81.1-99.3), 26 | - | - |
| UA | 571,673 | 42,645 | 95.7 (79.0-99.2), 23 | 94.1 (73.0-99.0), 17 | 100.0 (81.6-100.0), 17 | 94.7 (75.4-99.1), 19 | - | - |
| PL | 528,299 | 62,766 | 100.0 (91.6-100.0), 42 | 95.9 (86.3-98.9), 49 | 96.7 (90.7-98.9), 90 | 95.1 (88.1-98.1), 82 | 99.3 (97.6-99.8) | 99.0 |
| LT | 378,145 | 39,967 | 100.0 (79.6-100.0), 15 | 100.0 (81.6-100.0), 17 | 100.0 (34.2-100.0), 2 | 100.0 (64.6-100.0), 7 | - | - |
| FI | 327,474 | 29,512 | 100.0 (81.6-100.0), 17 | 100.0 (89.3-100.0), 32 | 100.0 (84.5-100.0), 21 | 100.0 (87.5-100.0), 27 | 99.7 (98.1-99.9) | 100.0 |
| SE | 244,227 | 28,697 | 100.0 (79.6-100.0), 15 | 100.0 (86.7-100.0), 25 | 95.7 (85.8-98.8), 47 | 100.0 (88.3-100.0), 29 | - | - |
| RO | 242,306 | 18,515 | 100.0 (85.1-100.0), 22 | 100.0 (85.7-100.0), 23 | 100.0 (61.0-100.0), 6 | 100.0 (75.7-100.0), 12 | - | - |
| CZ | 224,408 | 18,591 | 100.0 (85.7-100.0), 23 | 100.0 (87.1-100.0), 26 | 100.0 (75.7-100.0), 12 | 100.0 (72.2-100.0), 10 | 100.0 (98.7-100.0) | 100.0 |
| BY | 217,673 | 25,926 | 100.0 (64.6-100.0), 7 | 85.7 (48.7-97.4), 7 | 100.0 (56.6-100.0), 5 | 66.7 (20.8-93.9), 3 | - | - |
| BG | 216,587 | 12,484 | 100.0 (83.9-100.0), 20 | 90.0 (59.6-98.2), 10 | 88.9 (56.5-98.0), 9 | 100.0 (51.0-100.0), 4 | - | - |
| AT | 200,939 | 22,747 | 100.0 (85.1-100.0), 22 | 100.0 (89.3-100.0), 32 | 100.0 (74.1-100.0), 11 | 100.0 (74.1-100.0), 11 | 100.0 (98.7-100.0) | 100.0 |
| GR | 195,523 | 15,123 | 97.9 (88.9-99.6), 47 | 96.8 (89.0-99.1), 62 | 95.5 (78.2-99.2), 22 | 100.0 (83.9-100.0), 20 | - | - |
| CH | 176,847 | 13,662 | 100.0 (85.7-100.0), 23 | 100.0 (88.6-100.0), 30 | 95.2 (77.3-99.2), 21 | 100.0 (83.2-100.0), 19 | 100.0 (98.7-100.0) | 100.0 |
| EE | 153,232 | 7,373 | 100.0 (80.6-100.0), 16 | 100.0 (84.5-100.0), 21 | 100.0 (61.0-100.0), 6 | 100.0 (43.8-100.0), 3 | 95.3 (92.3-97.2) | 89.0 |
| HU | 149,625 | 16,018 | 100.0 (87.5-100.0), 27 | 100.0 (77.2-100.0), 13 | 100.0 (64.6-100.0), 7 | 100.0 (67.6-100.0), 8 | - | - |
| BE | 148,751 | 12,708 | 100.0 (87.5-100.0), 27 | 100.0 (85.1-100.0), 22 | 94.2 (84.4-98.0), 52 | 90.9 (80.4-96.1), 55 | 99.3 (97.6-99.8) | 100.0 |
| SI | 142,931 | 6,632 | 100.0 (86.7-100.0), 25 | 100.0 (79.6-100.0), 15 | 100.0 (34.2-100.0), 2 | 80.0 (37.6-96.4), 5 | 100.0 (98.7-100.0) | 95.0 |
| BA | 130,528 | 21,418 | 100.0 (20.7-100.0), 1 | - | 100.0 (51.0-100.0), 4 | 100.0 (20.7-100.0), 1 | - | - |
| NO | 127,621 | 14,195 | 100.0 (83.2-100.0), 19 | 100.0 (83.2-100.0), 19 | 96.9 (84.3-99.4), 32 | 100.0 (83.2-100.0), 19 | 99.3 (97.6-99.8) | 96.5 |
| LV | 125,484 | 8,035 | 100.0 (80.6-100.0), 16 | 100.0 (84.5-100.0), 21 | 100.0 (43.8-100.0), 3 | 100.0 (34.2-100.0), 2 | - | - |
| HR | 113,696 | 11,966 | 100.0 (86.7-100.0), 25 | 100.0 (80.6-100.0), 16 | 100.0 (64.6-100.0), 7 | 100.0 (56.6-100.0), 5 | 100.0 (98.7-100.0) | 99.5 |
| NL | 104,705 | 7,808 | 100.0 (84.5-100.0), 21 | 100.0 (88.3-100.0), 29 | 96.8 (83.8-99.4), 31 | 97.4 (86.8-99.5), 39 | 100.0 (98.7-100.0) | 100.0 |
| RS | 103,036 | 9,562 | 100.0 (83.9-100.0), 20 | 88.9 (67.2-96.9), 18 | 100.0 (34.2-100.0), 2 | 100.0 (34.2-100.0), 2 | 95.7 (92.7-97.5) | 89.5 |
| SK | 93,951 | 5,488 | 100.0 (85.1-100.0), 22 | 100.0 (80.6-100.0), 16 | 100.0 (77.2-100.0), 13 | 100.0 (83.2-100.0), 19 | 99.7 (98.1-99.9) | 97.0 |
| AL | 73,114 | 4,812 | 100.0 (64.6-100.0), 7 | 100.0 (51.0-100.0), 4 | 100.0 (34.2-100.0), 2 | 100.0 (43.8-100.0), 3 | - | - |
| MD | 60,638 | 1,977 | 100.0 (61.0-100.0), 6 | 100.0 (43.8-100.0), 3 | 100.0 (43.8-100.0), 3 | 100.0 (34.2-100.0), 2 | - | - |
| DK | 58,699 | 7,348 | 100.0 (85.1-100.0), 22 | 100.0 (82.4-100.0), 18 | 90.9 (62.3-98.4), 11 | 100.0 (70.1-100.0), 9 | 100.0 (98.7-100.0) | 100.0 |
| MK | 43,072 | 2,653 | 100.0 (64.6-100.0), 7 | 100.0 (64.6-100.0), 7 | - | 100.0 (34.2-100.0), 2 | - | - |
| XK | 36,735 | 2,599 | 100.0 (34.2-100.0), 2 | 100.0 (43.8-100.0), 3 | 100.0 (20.7-100.0), 1 | 100.0 (20.7-100.0), 1 | - | - |
| ME | 35,030 | 4,015 | - | - | 100.0 (34.2-100.0), 2 | - | - | - |
| CY | 28,890 | 1,019 | 100.0 (61.0-100.0), 6 | 100.0 (74.1-100.0), 11 | 100.0 (20.7-100.0), 1 | 100.0 (34.2-100.0), 2 | - | - |
| LU | 22,514 | 725 | 100.0 (70.1-100.0), 9 | 100.0 (78.5-100.0), 14 | 100.0 (43.8-100.0), 3 | 100.0 (20.7-100.0), 1 | 100.0 (98.7-100.0) | 100.0 |
| IS | 15,280 | 367 | 100.0 (56.6-100.0), 5 | 100.0 (74.1-100.0), 11 | 100.0 (64.6-100.0), 7 | 100.0 (72.2-100.0), 10 | 99.7 (98.1-99.9) | 100.0 |
| MT | 13,891 | 295 | 100.0 (61.0-100.0), 6 | 100.0 (61.0-100.0), 6 | 100.0 (43.8-100.0), 3 | 100.0 (34.2-100.0), 2 | - | - |
| GL | 10,033 | 211 | - | - | 90.0 (59.6-98.2), 10 | 94.1 (73.0-99.0), 17 | 98.3 (96.2-99.3) | 100.0 |
| FO | 9,274 | 189 | 100.0 (70.1-100.0), 9 | 100.0 (64.6-100.0), 7 | - | 100.0 (34.2-100.0), 2 | 100.0 (98.7-100.0) | 100.0 |
| AX | 7,938 | 338 | - | - | - | 100.0 (20.7-100.0), 1 | - | - |
| LI | 7,597 | 366 | - | - | - | 100.0 (20.7-100.0), 1 | 100.0 (98.7-100.0) | - |
| SM | 6,852 | 28 | - | - | - | - | - | - |
| SJ | 5,064 | 14 | - | - | - | 100.0 (20.7-100.0), 1 | - | - |
| MC | 3,776 | 50 | - | - | 100.0 (20.7-100.0), 1 | - | - | - |
| VA | 3,162 | 1 | - | - | - | 100.0 (20.7-100.0), 1 | - | - |

"Real searches" are `evals/forward/outside.ts`: for France, addresses written without commas and partly without a town. A dash means that no test has such rows.

**These countries are hardly tested.** The regional test has fewer than 10 tuning rows for TR (0), BY, BA, AL, MD, MK, XK, ME (0), CY, LU, IS, MT, FO, GL (0), AX (0), LI (0), SM (0), SJ (0), MC (0) and VA (0). For the five largest of them, TR, BY, BA, AL and MD, `written.txt` has 30 searches each from me: 151 of 152 are right. They come from the person who wrote the rules, so they show faults rather than measure a rate. The other small ones are untested apart from the columns above.

## By kind

**Regional test** (`evals/countries/test`)

| Kind | Tuning | Searches | Held | Searches |
|---|---|---|---|---|
| ALL | 99.6 (99.3-99.7) | 4146 | 99.6 (99.3-99.7) | 4214 |
| MEAN OVER KINDS | 98.9 (97.9-99.6) |  | 98.6 (97.5-99.5) |  |
| village with its district or region | 100.0 (99.5-100.0) | 830 | 99.1 (98.2-99.6) | 804 |
| postcode and town | 99.3 (98.3-99.7) | 697 | 99.7 (99.0-99.9) | 710 |
| town with its district or region | 99.9 (99.2-100.0) | 693 | 100.0 (99.5-100.0) | 705 |
| street address | 99.7 (98.9-99.9) | 667 | 99.9 (99.2-100.0) | 710 |
| town and country in its own language | 99.4 (98.4-99.8) | 632 | 99.7 (98.8-99.9) | 628 |
| accents left out | 100.0 (98.9-100.0) | 359 | 100.0 (99.0-100.0) | 378 |
| name in a neighbour's language | 100.0 (96.1-100.0) | 94 | 100.0 (95.1-100.0) | 74 |
| Cyrillic, with its region | 91.7 (80.4-96.7) | 48 | 89.7 (76.4-95.9) | 39 |
| town with two official names | 100.0 (88.3-100.0) | 29 | 100.0 (91.8-100.0) | 43 |
| river, abbreviation or epithet in the name | 100.0 (88.3-100.0) | 29 | 100.0 (89.8-100.0) | 34 |
| Greek | 100.0 (86.7-100.0) | 25 | 97.0 (84.7-99.5) | 33 |
| Greek village and the country, in Greek | 95.5 (78.2-99.2) | 22 | 96.6 (82.8-99.4) | 29 |
| neighbourhood and city | 100.0 (84.5-100.0) | 21 | 100.0 (87.5-100.0) | 27 |

**The same with one slip of the fingers** (`evals/noise.ts`)

| Kind | Tuning | Searches | Held | Searches |
|---|---|---|---|---|
| ALL | 95.1 (94.3-95.7) | 3899 | 94.5 (93.7-95.1) | 3932 |
| MEAN OVER KINDS | 91.6 (89.3-93.8) |  | 90.2 (87.8-92.4) |  |
| village with its district or region | 94.5 (92.6-95.9) | 777 | 94.1 (92.2-95.6) | 750 |
| postcode and town | 96.0 (94.2-97.2) | 670 | 97.7 (96.3-98.6) | 655 |
| town with its district or region | 98.3 (97.0-99.0) | 641 | 95.4 (93.5-96.7) | 669 |
| street address | 98.7 (97.5-99.4) | 629 | 98.2 (96.9-99.0) | 670 |
| town and country in its own language | 90.6 (88.0-92.7) | 586 | 88.1 (85.1-90.5) | 562 |
| accents left out | 96.1 (93.5-97.7) | 337 | 97.0 (94.6-98.3) | 362 |
| name in a neighbour's language | 84.8 (76.1-90.7) | 92 | 82.2 (71.9-89.3) | 73 |
| Cyrillic, with its region | 77.1 (63.5-86.7) | 48 | 78.4 (62.8-88.6) | 37 |
| river, abbreviation or epithet in the name | 88.5 (71.0-96.0) | 26 | 93.9 (80.4-98.3) | 33 |
| town with two official names | 96.0 (80.5-99.3) | 25 | 94.3 (81.4-98.4) | 35 |
| Greek | 88.0 (70.0-95.8) | 25 | 93.8 (79.9-98.3) | 32 |
| Greek village and the country, in Greek | 81.8 (61.5-92.7) | 22 | 74.1 (55.3-86.8) | 27 |
| neighbourhood and city | 100.0 (84.5-100.0) | 21 | 85.2 (67.5-94.1) | 27 |

**Real searches** (`evals/forward/outside.ts`)

| Kind | Tuning | Searches | Held | Searches |
|---|---|---|---|---|
| ALL | 96.8 (96.3-97.2) | 5580 | 96.7 (96.2-97.2) | 5578 |
| MEAN OVER KINDS | 93.2 (89.2-96.5) |  | 95.6 (94.0-96.8) |  |
| French address | 96.8 (96.0-97.4) | 2386 | 96.2 (95.4-96.9) | 2448 |
| French address, postcode only | 99.8 (99.4-99.9) | 1604 | 99.6 (99.2-99.8) | 1585 |
| airport | 94.8 (92.8-96.2) | 672 | 96.4 (94.7-97.5) | 687 |
| sight or station | 92.8 (89.6-95.1) | 348 | 92.4 (89.0-94.9) | 317 |
| city | 93.8 (89.4-96.4) | 192 | 94.4 (90.1-97.0) | 180 |
| street search to city | 96.7 (92.4-98.6) | 150 | 94.2 (89.4-96.9) | 156 |
| French address, misspelt | 88.7 (82.6-92.8) | 150 | 90.6 (84.8-94.3) | 149 |
| typed by hand | 100.0 (90.6-100.0) | 37 | 95.7 (79.0-99.2) | 23 |
| city, German name | 93.9 (80.4-98.3) | 33 | 96.7 (83.3-99.4) | 30 |
| region | 75.0 (40.9-92.9) | 8 | 100.0 (43.8-100.0) | 3 |

**The same with a slip**

| Kind | Tuning | Searches | Held | Searches |
|---|---|---|---|---|
| ALL | 91.8 (91.0-92.5) | 5316 | 91.5 (90.8-92.2) | 5324 |
| MEAN OVER KINDS | 85.6 (81.0-90.0) |  | 86.5 (79.2-91.0) |  |
| French address | 89.7 (88.4-90.9) | 2288 | 89.2 (87.9-90.4) | 2354 |
| French address, postcode only | 99.7 (99.3-99.9) | 1517 | 99.8 (99.4-99.9) | 1492 |
| airport | 90.1 (87.6-92.2) | 648 | 89.4 (86.9-91.5) | 671 |
| sight or station | 85.5 (81.2-88.9) | 330 | 86.4 (82.1-89.9) | 295 |
| city | 80.4 (74.0-85.6) | 179 | 78.1 (71.1-83.8) | 160 |
| French address, misspelt | 77.8 (70.3-83.8) | 144 | 80.7 (73.5-86.3) | 145 |
| street search to city | 92.1 (86.5-95.6) | 140 | 90.3 (84.6-94.0) | 154 |
| typed by hand | 93.9 (80.4-98.3) | 33 | 95.5 (78.2-99.2) | 22 |
| city, German name | 96.6 (82.8-99.4) | 29 | 89.3 (72.8-96.3) | 28 |
| region | 50.0 (21.5-78.5) | 8 | 66.7 (20.8-93.9) | 3 |

**Villages people visit:** of 119 that I named from memory (Hallstatt, Giethoorn, Кижи, Οία), typed by name alone, 115 are found. Zaanse Schans isn't in GeoNames as a settlement. Άσσος, Holašovice and Hum have a namesake that ranks higher.

**Confidence,** share of answers that reach it:

| | 0.3 | 0.5 | 0.7 | 0.9 |
|---|---|---|---|---|
| right (18,612) | 94.9 | 92.0 | 87.5 | 60.3 |
| wrong (863) | 39.7 | 33.6 | 28.9 | 15.3 |
| places of other countries (10,971) | 3.6 | 1.7 | 0.8 | 0.2 |
| not a place (6,054) | 3.0 | 2.5 | 1.4 | 0.3 |

A number beside a word is still too sure with the country given: "Audi 80331" gets 0.57, "Client 75008" 0.51, "Password 90210" 0.44.

## What is still wrong most often

1. **French addresses without commas**, 77 of the 179 wrong real searches. Nothing shows where the street ends. A misspelt or far hamlet in the street's name can still beat the town at the end. The engine could give more: with the weights in `WANTS.md` the score rose from 95.8 to 97.3 at 16:50. My later street rules brought part of that, so the rest is unmeasured.
2. **Airports**, 35 of the 179. Most have the name of a village with a larger namesake (Bykovo, Donskoye, Reichelsheim).
3. **Short misspelt words** ("Lwóq", "Keiv", "Praa") find nothing, as the reader only corrects words of five letters or more.
4. **Russian hamlets.** 147,398 of 207,120 settlements fit. The rest have no population in GeoNames and few other names.

## What no pack could get right

- **Namesakes with nothing to tell them apart.** Serbian addresses give no region or postcode, and Trnavci, Plana and Staro Selo exist several times. The same goes for "2 Rue de la Vierge Gennes" and "Mühlhausen". The larger place is the better guess, and it's sometimes wrong. A pack could only help by offering several answers: the right one is among the first five for about 99% of real searches.
- **Farms and streets that aren't in GeoNames.** Estonian addresses often start with a farm ("Vainu, Ülgase, Harju maakond").
- **Rows with a wrong truth.** "Мартинівка, Вінницька область" has a point in another region.

## How it works

- `index.ts` holds one line of facts per country: spelling, words for streets and sights, postcodes, short forms, extra names. `patterns.ts` turns them into rules for the engine, `words.ts` has the longer word lists.
- `mend.ts` corrects the source while a pack is built: missing districts, and postcodes that GeoNames put in the middle of a region.
- **Russian names are folded back to their usual Latin spelling.** The pack can then rebuild most names and needn't store them twice, which made room for about 16,000 more villages.
- **A postcode ends a French search** ("12 rue X 35340"), so everything between the house number and it is dropped. That took these from 98.5 to 99.8%.
- **"00000" in front of a search** tells the reader that a street or a sight came first, so that the last name counts.

## Building them again

Do this whenever the engine changes its format. The first command builds, scores and runs the judge (4 minutes, $0.23), the second puts the packs into `models/countries/dist` and checks their sizes.

```sh
sh models/countries/rules/europe/make.sh datasets/packs/europe/dist all --misses
sh models/countries/rules/europe/final.sh
```

`score.ts` alone scores a folder of packs: `node models/countries/rules/europe/score.ts packs=models/countries/dist [only=DE,FR] [--misses]`. With `--held` it prints totals only.

## Not done

- **Nobody has these countries:** GE, AM, AZ, AD, GI, GG, JE and IM belong to no group. `models/countries/engine/defaults.ts` covers countries without an engineer.
- **With the router in front, nothing was measured here.** All scores have the country given.
- **`evals/countries/judge --sealed` wasn't run.** That's for `attack`.
