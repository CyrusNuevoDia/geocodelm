# Test: places in a text, and shared names

Judges `places()`, `candidates()` and `forward(text, { near, country })`. Written before any of them existed.

```sh
node --max-old-space-size=8000 extras/text/test/build.ts   # writes data/text-test/{tuning,held}.jsonl
node extras/text/test/score.ts <module or package>          # tuning half, add --misses to list what went wrong
node extras/text/test/score.ts <module or package> --held   # held half, totals only
```

The target is a module that exports `open()`, or a folder with `dist/index.js`. A method it lacks is skipped. Builders read and tune on the tuning half only: don't open `texts/held`, `data/text-test/held.jsonl`, or run `--held`. That's for the coordinator, once per finished package.

## What's in it

| | Tuning | Held |
|---|---|---|
| Texts (from this many wordings) | 956 (357) | 802 (330) |
| Places in them | 1,690 | 1,367 |
| Texts without a place | 140 | 154 |
| Shared name with a country | 308 | 292 |
| Shared name with a point nearby | 288 | 312 |
| US cities from geocoder-tester, country given | 153 | 147 |

The halves differ in make-up, because whole wordings move together, so their totals aren't like for like. Compare a package with a baseline on the same half, not one half with the other.

| Texts | travel | news | job | shipping | signature | list | table | chat | no place |
|---|---|---|---|---|---|---|---|---|---|
| Tuning | 162 | 138 | 113 | 88 | 84 | 60 | 64 | 107 | 140 |
| Held | 162 | 99 | 113 | 80 | 27 | 60 | 52 | 55 | 154 |

| Texts | ar | de | en | es | fr | it | ja | nl | pl | pt | ru | tr | zh |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Tuning | 60 | 88 | 140 | 57 | 63 | 54 | 88 | 66 | 64 | 59 | 78 | 67 | 72 |
| Held | 61 | 40 | 135 | 72 | 65 | 72 | 32 | 60 | 53 | 67 | 41 | 55 | 49 |

**The texts were written for this test**, by Claude, not collected. They come as travel plans, job adverts, news, shipping notes, signatures, lists, tables and chat, in 13 languages: Arabic, Chinese, Dutch, English, French, German, Italian, Japanese, Polish, Portuguese, Russian, Spanish and Turkish. Most have gaps that `build.ts` fills four times with towns from cities500, twice drawn by population and twice evenly. The texts without a place are one-offs about people, companies and words that are also towns: Paris Hilton, Orange, *Essen*, *Natal*, *Of*, 福岡さん, الظروف القاهرة.

A wording is in one half only, so the held half shows how a package reads sentences its builder hasn't seen. Shared names are split by name. The US rows keep the halves of `bench/cases.ts`, so this doesn't uncover anything `bench/outside.ts` holds back.

## Where the truth comes from

- **Stretches** are recorded as each text is put together, not searched for afterwards. "Austin, Texas" is as right as "Austin", and 横浜 as right as 横浜市.
- **Locations** are GeoNames cities500. A bare name is only used if no namesake is more than a third as big; otherwise the text names the region or country.
- **Countries and regions** are marked but optional. Finding them, or not, changes no score. They get a line of their own.
- **Shared names:** with a country, the one clearly biggest town of the name there, and some other country has the name too. With a point 50 to 300 km away, the town of that name nearest to it, every other being at least twice as far, or four times if it's over ten times bigger.
- **US rows:** the coordinates in geocoder-tester.
- Names that `bench/queries.ts` holds back never appear, so München and some others are missing.

## How it's scored

Each answer is paired with at most one place. "Any overlap" counts pairs, "exact stretch" those with the right start and end, and "right place" those within 25 km, whatever the stretch. "Whole text right" means every place found within 25 km and nothing else answered. Ranges are 95%, from redrawing whole wordings 1,000 times, since four fills of one sentence aren't four independent tests.

Scores to read first: **right place** precision and recall over all texts, **texts without a place that got an answer**, and the two **a smaller one** rows. Taking the biggest town of a name gets nearly every **the biggest of the name** row for free.

## To beat

Tuning half, 24 December, 14:55. `baseline/list.ts` is a list of the names in cities500, longest match first, biggest town of the name. It reads the whole GeoNames file, so it can't ship. `baseline/package.ts` sends every run of one to four words to `forward/both/10mb` (13:52 build) and keeps answers with a confidence of 0.9 or more. Neither was tuned.

| | List | Package |
|---|---|---|
| Right place, precision | 73.0 (69.0-77.0) | 55.8 (52.1-59.8) |
| Right place, recall | 85.9 (83.9-87.6) | 94.7 (93.2-96.1) |
| Exact stretch, precision and recall | 73.4 and 86.3 | 55.3 and 93.8 |
| Any overlap, precision and recall | 76.1 and 89.5 | 58.8 and 99.7 |
| Whole text right | 53.7 (49.1-58.3) | 41.1 (35.7-46.2) |
| Texts without a place that got an answer (lower is better) | 59.3 (50.7-67.1) | 80.7 (73.6-86.4) |
| Shared name with a country: a smaller one, first answer | 100 | 6.3 (2.3-10.2) |
| Shared name with a point: a smaller one, first answer | 100 | 5.4 (1.6-10.1) |
| US cities, first answer (at most 96.1) | 94.1 (89.9-98.0) | 85.0 (78.8-90.7) |

The package finds nearly every place already. What it lacks is knowing when a word isn't one, and any use of the clue. The package baseline takes about three minutes for the 956 texts, so asking about every run of words is also too slow to ship.

## Can it fail?

`prove/` holds four answerers, run on the tuning half:

| | Whole text right | Right place | Exact stretch | Any overlap | Shared names, first answer |
|---|---|---|---|---|---|
| `perfect.ts` | 100 | 100 | 100 | 100 | 100, US rows 96.1 |
| `empty.ts` | 14.6 (the texts without a place) | 0 | 0 | 0 | 0 |
| `shifted.ts`, one letter late | 100 | 100 | 0 | 100 | |
| `lost.ts`, all at 0°, 0° | 14.6 | 0 | 100 | 100 | 0 |

96.1 is the most anyone can get on the first answer there: the US list has some names for several towns, with the same clue. The scorer prints that limit.

## Truths checked by another route

On the tuning half only. The held half comes from the same code and wasn't checked separately.

- `outlines.py` looks up every town in Overture's area outlines. Of 2,048 (1,374 in texts, 674 shared names), 2,043 lie in the right country. The other five are on a coast or a border, or in Western Sahara, which Overture gives to Morocco. 1,770 lie inside a mapped town area, and for 1,441 one of those areas has the same name. That's only partly independent: `reverse/labels` tied outlines to GeoNames places by name.
- `rivals.ts` looks for namesakes in the full GeoNames list, five million settlements. Of 1,288 towns written without a region or country, 13 have one elsewhere at least a third as big. All 13 are villages of under 1,000 people, so about 1% of those truths are open to argument. They were left in.

## What it can't show

- **How often real text looks like this.** One in seven texts has no place, real mail has far more. Precision here isn't precision in the wild.
- **Real mess.** No misspellings, no all-capitals, no missing accents, and no full street addresses. Inflected names (*w Krakowie*, в Казани, Ankara'dan) are in a few texts only; the rest was worded to avoid them.
- **Thirteen languages equally.** Several ideas recur across languages, so they aren't independent, and the ranges don't know that. A single language has 32 to 140 texts in a half, too few to rank packages by. In Arabic, Chinese, Japanese and Russian the even draw only takes towns whose local spelling GeoNames leaves in no doubt, and foreign towns come from a list of about 20 famous ones.
- **Good spelling of foreign towns.** Outside a hand-written list of about 30 cities per language, a foreign town has its GeoNames name, which may be English.
- **Natural names.** Drawn evenly, some are districts or oddities nobody writes, such as "Nieuwe Kerk en omgeving".
- **Hard choices between namesakes.** Truth on shared names follows a rule about size and distance on cities500, and any package that holds the same list and applies the clue gets 100, as `baseline/list.ts` does. It catches a package that ignores the clue or lacks the town, nothing subtler. The US rows are the only ones with an outside truth.
- **Towns missing from GeoNames cities500**, and countries or regions as answers, which `extras/areas/test` covers.
- **Known faults, left in** so the hashes and baselines stay true: one English news text has stray square brackets around "Paris Hilton", and "Mobile, Alabama" is marked as a single stretch, so answering the town and the state apart costs precision there. Only locations were checked by another route. Nobody else has read the texts, the marked stretches in the fixed ones, or the claim that the others name no place.

## Files

`texts/` holds the wordings, `names.ts` how towns are called in each language, `split.ts` sorts new wordings into halves. Changing any of them changes the test, and old scores no longer compare. The scores above belong to:

```
b2c9d82dccd9ab2739d4df893626099fc2bf3a97a312f30ada74960f53819807  data/text-test/tuning.jsonl
77c60bd79a5d0e93a084c1d2099282fe14f8eba7f417a3528789f3ef37a7b634  data/text-test/held.jsonl
```
