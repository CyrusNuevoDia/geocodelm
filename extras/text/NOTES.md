# Places in a text, and shared names

Wraps any package that has `forward(text)`. `places()` finds the towns in a longer text, `candidates()` lists everyone who bears a name, and `near` and `country` settle whose it is. It's 39.7 KB (39,713 bytes) after brotli, code and data in one file, and it has no data files of its own.

## Use

```ts
import { create } from "extras/text/dist/index.js"

const { forward, candidates, places } = create(pkg, files, areas)
places("We moved to Paris, Texas")                             // [{ start: 12, end: 24, text: "Paris, Texas", kind: "town", name: "Paris", … }]
candidates("Columbia", { near: { lat: 38.6, lng: -92.6 } })    // Missouri first, then the others. `limit` is 5
forward("London", { country: "CA" })                           // Ontario
```

- `pkg` is an open forward package.
- `files` maps the names in its `dist` to their bytes: `places.bin`, `aliases.txt`, `chinese.txt` or `sounds.txt`, and `memory.bin`. It isn't needed if the package has `names` itself (see the hook).
- `areas` is optional: anything with `find(text)`, such as what `openAreas` in `extras/areas` returns. With it, `places()` also returns countries and regions. Without it, it returns towns only.

What to expect:

- **`forward(text)` without a clue is the package's own answer,** unchanged, and it's always `candidates(text)[0]`.
- **`country` is a filter in `forward` and `candidates`.** In `places` it only makes that country's towns likelier, because a letter from Canada may still mention Paris. A code that isn't two letters throws a RangeError when the name isn't on record.
- **`confidence` means different things.** In `places` it's the chance that the stretch is that town. In `candidates` with a clue it's a share among the namesakes. Otherwise it's the package's own.
- **A name that doesn't exist still gets a guess,** because the package always guesses. "qzxqzx" comes back at 0.0003.

## How it works

1. **An index of names** (`src/names.ts`) is made from the package's files on the first call that needs it. Each name is a 32-bit hash beside its place's number, sorted, so one lookup is a binary search.
2. **Every stretch of up to five words that is a name is proposed** (`src/spans.ts`). In Chinese and Japanese it's every run of two to eight characters. Russian, Polish, Finnish and Hungarian endings, Korean particles, and Arabic and Hebrew prefixes are undone first. ", Texas" and " (France)" are taken in if there's such a town in there. A name that isn't on record is proposed only right after a word such as "in" or "city", or alone on its line or between commas.
3. **Each gets a score from 66 facts:** size, capitals, the word before, whether it's also a common word or a first name, whether it stands alone, whether other places are near. The weights are five logistic regressions, for text with capitals, text in all small or all capital letters, Arabic and other scripts without capitals, and Chinese and Japanese with and without known spellings.
4. **The package is asked only about the ones in doubt,** at most 6 times and once more per 100 letters. Its answer changes the score, and replaces the town if the two disagree and it's sure.
5. **The best set that doesn't overlap** is kept, out of everything that scores at least -0.5.

`near` weighs a namesake by its population and distance, both in doublings. A doubling of the distance costs 3 doublings of population, and a city people know from far away gets up to 13.5 extra. So Columbia near Missouri is the one there, and Paris is the French one from 75 km outside Paris, Texas.

### The word lists

`build/written.txt` has lists written by hand for 27 languages: words before a place, titles, first names, everyday words. `build/words.ts` adds the words that Chromium's menus use in those languages. It keeps only words that are also a place, since nothing else can be mistaken for one, and stores the long lists as hashes. One word in 128 looks common when it isn't, and one in 256 looks like a first name. That can't happen to a town of over 65,000 people whose name is one word in Latin letters: a listed word that has the hash of one is left out.

## The hook a package should offer

Making the index takes 0.6 to 0.8 s and 35 MB of memory, only because the package keeps its own tables to itself. A package that offers `names` with this shape needs none of it, and `files` can go:

```ts
type Names = {
  find(text: string): { id: number; main: boolean; size: number; written?: boolean }[]
  tells: boolean
  town(id: number): { name; region; country; lat; lng }
  area(text: string): Set<number> | undefined
  inside(id: number, area: Set<number>): boolean
  isCountry(area: number): boolean
  countryOf(area: number): string
}
```

- `find` returns every place with exactly this name, biggest first. It matters most, because it's called for every stretch of a text, so it has to take microseconds and never run the model. `main` is false for another name of the place, `size` is the base-2 logarithm of its population, and `written` says whether the place is known to be written in just these Chinese characters.
- `tells` is whether `written` is ever there.
- `area` returns the regions and countries a text can mean, as numbers for `inside`, `isCountry` and `countryOf`.

`forward/both` already has all of this inside. Its own lookup would do, if it can be called without the model. The hook works on this side: given `names` and no files, all 1,705 rows of the tuning half come out the same. No package offers it yet.

## Scores

All on the tuning half, with a frozen copy of `forward/both/10mb` in `data/text/package` (its `index.js` has sha256 268d52f8…). The package has been rebuilt since. On that build (f0599656…, 15:53) `score.ts` gives 99.0 and 97.0, so nothing needs to be learned again. **The held half was not scored**, because the test's README reserves it for the coordinator.

| Places in 956 texts | Right place, precision | Recall | Places in the 140 texts without one |
|---|---|---|---|
| Name list, the test's baseline | 73.0 | 85.9 | 59.3 |
| Package alone, the test's baseline | 55.8 | 94.7 | 80.7 |
| **This, out of fold** | **97.4** | **96.4** | **6.4** |
| This, on the rows it learned from | 99.0 | 96.9 | 7.1 |

**Use the out-of-fold row.** There, every wording is judged by weights that never saw it. It's still a little kind, because I read the mistakes on this half while choosing the facts and the lists. `learn.ts` prints it and the test's `score.ts` the last row, and they count overlaps slightly differently.

- 0.7% of 3,900 Chromium messages, which name no place, get an answer. In the 14 languages that the test doesn't cover it's between 0 and 1.8%, but 3.4% in Hebrew. Nothing measures how many places are found in those. I tried one sentence in each of ten, and all are right now, after I had fixed Finnish, Hungarian, Korean and Hebrew because of them. Two sentences in Czech found nothing.
- All small or all capital letters, out of fold: precision 95.1, recall 95.3.
- With `areas`, 6 countries or regions came out of some 19,000 messages, all wrong, and 2 in the tuning half, both right. That says little about how many it misses.

| Shared names, first answer | Rows | Package as is | This |
|---|---|---|---|
| US cities, country given (96.1 is the most possible) | 153 | 85.0 | 94.1 |
| Country given, a smaller one | 128 | 6.3 | 100 |
| Country given, the biggest | 180 | | 100 |
| Near it, a smaller one | 129 | 5.4 | 90.7 |
| Near it, the biggest | 159 | | 100 |

In all 749 the right one is among the first five. The three numbers behind `near` were chosen on these rows.

**Smaller packages** (scored with `score.ts`, so on the rows it learned from):

| Package | Precision | Recall | Whole text right | Near it, a smaller one |
|---|---|---|---|---|
| 10 MB, `work/10mb-release` | 98.6 | 96.9 | 92.6 | 90.7 |
| 5 MB, `work/5mb-benchmark` | 98.0 | 93.4 | 88.7 | 90.7 |
| 2 MB, `work/s2-g` | 97.7 | 91.8 | 86.5 | 89.9 |
| 1 MB, `work/s1-a` | 92.5 | 60.5 | 53.1 | 51.9 |

The 5 MB package has no spellings, so Chinese and Japanese suffer. Out of fold, Chinese gets 85.7 precision and 63.6 recall with it, and Japanese 96.7 and 75.3. The 1 MB package simply lacks most of the names.

## Speed

On 2 Modal cores in Node, with the 10 MB package:

| | Time | Questions to the package |
|---|---|---|
| First call, which makes the index | 0.76 s | |
| One short text, median | 12 ms | 1.1 |
| 500 words of English | 0.36 s | 27 |
| 500 words of Arabic, the slowest | 0.51 s | 36 |
| 1,000 letters of Japanese | 0.30 s | 17 |

The long texts are test texts strung together, with 60 to 110 places each, so ordinary prose costs less. Another run on a faster machine took a quarter less.

## Rebuild

```sh
cloud/run cpu=1 memory=4 note=text -- 'sh extras/text/build/freeze.sh'    # once: freezes two packages under data/text
cloud/run cpu=16 memory=40 minutes=8 note=text -- 'extras/text/build/made.sh data/text/package data/text/small --misses'
cloud/get data/text/made && cp data/text/made/*.ts extras/text/src/made/
cloud/run cpu=2 memory=8 note=text -- 'extras/text/build.sh; BUILT=extras/text/dist/index.js node extras/text/test/score.ts extras/text/open.ts --misses'
```

**To learn against a newer package,** first delete `data/text/package`, `data/text/small` and `data/text/answers-*.json` on the volume. The answers are kept by text alone, so old ones would be reused.

The numbers here are those of the bundle with sha256 c39d7c68…. `dist` isn't in git. `cloud/get extras/text/dist` fetches it from the volume, and `build.sh` makes it again.

`$PACKAGE` in `open.ts` picks another package, and `$AREAS` the `areas.bin` of `extras/areas`. In `build/`:

- `check.ts` has the brief's own examples and awkward input.
- `speed.ts` makes the table above.
- `near.ts` sweeps the cost of distance.
- `areas.ts` counts countries and regions.
- `why.ts "a text"` shows what made each score.

Move `LEAST` in `src/index.ts` to trade one kind of mistake for the other. Out of fold, 0.5 gives 98.7 precision and 91.3 recall, and -1 gives 95.1 and 97.2.

## Known faults

The three commonest mistakes, counted by hand among the 60 listed out of fold (every text without a place, and half of the others):

1. **A real place is missed, 31.** The name is also a word (Echt, Ordu, Новая деревня), or it's small or foreign and stands in a list or table with little around it. Nine are Chinese.
2. **A person or a company is taken for a town, 16.** Lorca, Энгельс, Dunn, 小川, "a new dog called Boston".
3. **An ordinary word is taken for a town, 10.** Гусь, Marine, 積み込み.

In the other three the stretch is right and the town isn't.

- **A town in small letters is skipped in a text that also has capitals:** "I live in berlin". "i live in berlin" works. Proposing them would double the words that can go wrong.
- **Thai, Lao, Khmer and Burmese find nothing or little.** They have no word lists and names there are long.
- **Finnish and Hungarian towns that change their stem** (Helsinki, Helsingissä) are missed, and so are Czech ones (Praha, v Praze).
- **`places` misses Columbia** in "We drove through Columbia", because the package's hints also read it as Colombia and names of countries are held back. `candidates("Columbia")` is fine.
- **With `areas`,** a country or region is found only if the package's own hints know the name too, so "en Italie" works and "en Bavière" doesn't. Dropping that condition turned Google into Coclé. I tried it with an index built from an unfinished `extras/areas` at 15:32.
- **The index reads the file layout of `forward/both`** through four modules in `forward/table/src`. If the layout changes, this has to be bundled again, and without the hook it can't wrap a package with another layout.
- **`near` still picks the far one for 12 of 129,** mostly a town under 30,000 with a famous or much bigger namesake (Philadelphia, Valencia, San Antonio).
- It was never run in a browser or a Worker. The bundle has no `node:` imports and uses `atob`, `Intl.DisplayNames` and typed arrays.
