# Postcodes

"90210", "SW1A 1AA" and "28 rue d'Aubervilliers 75018" give a place. It runs in Node, workerd and Chromium, with no dependencies.

## For `extras/api`

```ts
import { open, openTowns, settle } from "../postcodes/src/index.ts" // or postcodes/dist/index.js

const postcodes = open(bytes, { towns: openTowns(placesBin) })
const codes = postcodes.find(text, { near, country }) // [] when there's no postcode
```

`bytes` is `dist/5mb.bin`, which ships as `dist/5mb.bin.br`. `openTowns` takes the `places.bin` of `forward/both`. For `forward/table`, whose names are in a file of their own, it's `openTowns(placesBin, namesTxt)`, and leaving that out throws.

Always pass `towns`. The answers take their names from it, and a town in the text is what decides between countries: without it, code and town in France is right in 43.0% instead of 98.8%, and `name` is only the country's.

**Weighing it against the town search.** Search the whole text with both, once each:

1. `codes` is empty: the town answer stands.
2. Otherwise the answer is `settle(codes, town)[0]`. The town never replaces the postcode. It only picks among the postcode's own readings.

Watch out for answers still under 0.7 after `settle`, when the text has words in it. A single unknown word beside a number may be a village ("59440 Dourlers") or not ("Score 10115"), and the reader can't tell, so both get about 0.3 to 0.62. Take them if the text comes from an address field. In a general search box, treat them as a suggestion. On the tuning half 6% of the answers were that unsure, and 93% of those were right, but nearly all of its texts do hold a code.

`settle` puts the reading within 60 km of the town first. If there's none, the postcode's own first reading stands, unless its confidence is under 0.5 and another reading is in the town's country.

Percent right (right country, within 25 km), tuning half, from `node extras/postcodes/score/joint.ts extras/postcodes/dist/5mb.bin.br` with `forward/both/10mb`:

| Text | Cases | Town search alone | Postcodes alone | Settled |
|---|---|---|---|---|
| full address, France | 1,251 | 86.3 | 99.9 | 99.9 |
| code and town, France | 854 | 82.9 | 98.8 | 98.9 |
| full address, elsewhere | 34 | 94.1 | 100 | 100 |
| code and town, elsewhere | 30 | 96.7 | 100 | 100 |
| well-known code, typed by hand | 36 | 47.2 | 100 | 100 |

- Some reading lay within 60 km of the town in 1,873 of 2,210 texts, and it was right every time.
- In the other 337 the town was right at most once in a hundred, however sure it was: "Beaumont 63110" is in France and not in Texas. The postcode was right in 99.5% when it said 0.9 or more, 96% from 0.5 to 0.7, and 6 of 10 from 0.3 to 0.5.
- Where they agree, either point will do. Within 10 km of the code it's 98.5% for the postcode's and 97.3% for the town's.

**On the held half**, scored once with the finished reader, it's less good than on the tuning half: 95.3 against 99.0 for the 5 MB file and 95.4 against 99.2 for the 10 MB one, where the score is the percent found plus the percent left alone, less 100. Full French addresses were right in 99.4%, code and town in France in 98.3%, and addresses elsewhere in 92.0% (46 of 50). The biggest drop is in numbers that aren't postcodes. None of the tuning half's got one, but of the held half's, 4 of 37 order and reference codes did, 2 of 33 house and room numbers, and 1 of 38 quantities and models. The words that mark such numbers were collected on the tuning half, so expect the held half's rate or worse.

Regions, zones and areas weren't measured against postcodes. I'd put a postcode of 0.7 or more ahead of them.

**Confidence.** At 0.5 or more it was right in 97% or better of those texts. They're nearly all French, though. With as many rows from each of 84 countries, "code town" and nothing else, 0.5 to 0.7 was right in 82%, 0.7 to 0.9 in 97% and more than that in 99%. Below 0.5 it means a real code that several countries use: "12345" is in New York State, Berlin and Zhytomyr. The list has them all, so show it, or pass `near` or `country`.

**`start` and `end`** mark the code in the text with its prefix ("D-80331"), so the rest can be searched for a street or a house.

**Opening** takes 1 to 5 ms and reads only the header. A text without a digit returns at once, unless it's a few letters that could be a code by themselves. The first text that may hold a code indexes the places, about 55 ms in Node and Chromium and 40 in workerd, once. A country unpacks when it's first asked about, so other early searches can take up to 35 ms. After that it's 0.6 ms a search.

## Which file

| Package | File | KB | Codes within 25 km | Countries evenly | By people | Score, tuning half | French address: town search alone, and settled |
|---|---|---|---|---|---|---|---|
| 1 MB | none | | | | | | |
| | `1mb` | 48 | 87.1 | 86.9 | 76.0 | 76.0 | 74.4, 68.8 |
| 2 MB | `2mb`, if there's room | 82 | 91.3 | 93.5 | 87.0 | 87.5 | 84.7, 88.1 |
| 5 MB | **`5mb`** | 250 | 99.8 | 100.0 | 100.0 | 99.0 | 84.7, 99.9 |
| 10 MB | **`10mb`** | 554 | 99.8 | 100.0 | 100.0 | 99.2 | 86.3, 100 |

KB are with brotli. The code adds 13 KB.

- The 1 MB package is better without one, because its file is so coarse that it makes addresses worse.
- The 2 MB file is worth 82 KB mostly for codes without a town. It keeps only the first four digits, so it can't always tell whether a code exists, and **its confidences are too high**: 0.97 and more was right in 93%.
- The 10 MB file scores about the same as the 5 MB one, since the score stops at 25 km. What it adds is precision: a bare code lands within 2 km in 75% instead of 10%.

The curve, from `node extras/postcodes/build/build.ts <name> <reach> <miss>`, in KB and percent of codes within 25 km, by code and by people: 19 KB 88 and 51, 34 KB 93 and 73, 56 KB 96 and 85, 105 KB 98 and 95 without knowing which codes exist. With that, 204 KB 98 and 95, 232 KB 99 and 98, 246 KB 99.8 and 100, 464 KB 99.8 and 100. Knowing which codes exist costs 111 KB, and it's what keeps order numbers from becoming postcodes: the files without it stayed quiet in 75% of such texts instead of 100%.

To build them:

```sh
SLOPE=0.3 node extras/postcodes/build/build.ts 5mb 24 50 24
CUT='{"JP":7,"PT":7,"SG":6}' node extras/postcodes/build/build.ts 10mb 5 60 24
DIGITS=4,4 node extras/postcodes/build/build.ts 2mb 22 30 24
bash extras/postcodes/score/runtimes.sh 5mb forward/both/10mb/dist   # also bundles dist/index.js
```

## How it works

Codes that follow each other mostly lie close together, so the file has each country's codes as distances to the next, cut into runs that share one point. No town name is stored. Dubai's ten digits are coordinates, so its codes take no bytes.

The reader finds everything shaped like some country's code, and drops readings that don't exist there. What's left is weighed by the words around it: a prefix, "CEP" or "PLZ", a state, a street word, the alphabet, and above all a town of that country near the code. When the town is in no list, as with "59440 Dourlers", it asks which country spells its towns like that, from three-letter groups in the places' own names. That took code and town in France from 93.1 to 98.8, and right countries over 84 countries evenly from 62% to 76%.

## What's still wrong

- One unknown word and a number is often taken for a village and its code. Of 82 such texts, written to be difficult after the held half was scored, 18 got a postcode: "Audi 80331" and "Password 90210" at about 0.6, and "Room 2000 Sydney Hotel" at 0.98, since 2000 is Sydney's code. They're in `score/quiet.ts`, and nothing has been tuned on them.
- Four-digit codes beside a village that isn't in the places give nothing about half the time in Austria, Switzerland and Denmark, and 7 in 10 in Australia. "3350 Weibern" looks like "1250 Broadway", so only a name that's clearly not English counts as a town.
- An unlisted French village can still go to the US or Mexico: "62550 Marest" goes to Illinois. That's 10 of 855, and passing `country` or `near` settles it.
- In the 5 MB file a point can be up to 24 km from its code: "33127" gives Bordeaux and not Saint-Jean-d'Illac.
- The file has gaps. Quito's codes are missing, and the city of Buenos Aires is only found beside its name.
- GeoNames lists Guernsey, Jersey and the Isle of Man under the United Kingdom too. This answers GG, JE and IM.

The codes are from GeoNames, CC BY 4.0, so the package has to credit it.
