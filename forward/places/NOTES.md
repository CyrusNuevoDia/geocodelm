# Villages: up to 3 million names in 3 to 7 MB, in local scripts too

GeoNames knows 5.2 million settlements, and our packages know the 237,941 of cities500. This module adds the rest, as many as fit. It stores where each name is, but not the name: whoever searches for a village types its name.

There are two families of files. `*-local-*` also hold the names in each country's own script (后家村, Ивановка, Νικόπολη) and are the newer ones. The others hold only each settlement's main name, which GeoNames nearly always writes in Latin letters.

(`extra.py` in this folder is older and separate. It makes the list of Overture villages.)

## Use

```ts
import { open } from "./reader.ts" // no dependencies, 2.8 KB minified and compressed

const villages = open(bytes) // a Uint8Array of the file. It keeps using those bytes, so don't change them
villages.find("oberkaltbrunn") // { lat, lng, region: "DE.01", country: "DE", sure: 0.998 } or null
villages.find("后家村") // in a `-local` file. No other call, and no script to name
villages.names // how many it holds
```

- **Fold the name first** with `fold(text)` from `forward/table/src/text.ts`. Ask for one name at a time: `find` knows nothing about streets, commas or countries.
- **The result has no name.** Show what the user typed.
- **Only main names and local ones are stored.** Other Latin spellings aren't, and neither are foreign ones. The table below says how many settlements that finds.
- **`region`** is GeoNames' admin1 code, exactly as GeoNames gives it. 99.3% of the names stored have a region that's named in `admin1CodesASCII.txt`.
- **The position is the middle of a disc**, 12.8 km off at the median and never more than 20 km. Say "about here", not an address.
- **`sure`** is the chance that the answer is right, if the text is the name of some settlement in GeoNames. It knows nothing about text that isn't. About one text in 230 gets an answer by accident (see below), so a caller that asks for every run of words in a sentence will collect wrong answers. Ask only when the main package has no good answer, and let a country or region in the search veto a `find` in another one.
- **Names shared by several settlements** come last, so of the files here only the four 6 MB ones and the guesses have any. They stand for the most populous bearer, with a `sure` of 0.42 to 0.44. The 175,375 of them in `release-6000` find about 210,000 more settlements, and give a namesake's place for about 720,000, so leave them out if you can.
- `find` also tries a few other spellings if the name isn't there: "koeln" as "koln", "st" as "sankt" and "saint", and back.

- **`forward/both` passes names in any script on to `find`**, but its `elsewhere.ts` drops an answer when what follows the comma isn't a country or region it knows, and it knows country names in eight Western languages only. So "Ивановка, Россия" gets nothing there.

In files made since 15:35, katakana finds hiragana and the Persian and Urdu forms of ی, ک and ہ find the Arabic ones, and the other way round (`same` in `reader.ts`). Simplified and traditional characters don't find each other, except where GeoNames lists both.

Files are on the volume, `cloud/get data/villages/release-local-5000.bin`. **`benchmark-*` leaves out every name cities500 knows within 25 km, and only it may be scored with `bench/score.ts`.** `release-*` has everything, and its letter model was trained on everything too, so nothing of it may go into a benchmark package. In `benchmark-local-*` a settlement is left out altogether if it's in cities500 or if any of its names, in any script, is known there within 25 km.

**Bundle a package again before you give it a file made since 15:35.** An older copy of the reader opens it without complaint and gives wrong places for some names, most of all those in other scripts.

## With local names, 3 to 7 MB

| File | Names | Of those, local | Found by main name | By local name | By either | False answers |
|---|---|---|---|---|---|---|
| release-4000, for comparison | 1,676,603 | next to none | 1,676,796 | 203 | 1,676,902 | 0.51%, 0.42% |
| release-local-3000 | 1,240,374 | 324,815 | 915,819 | 307,513 | 1,131,975 | 0.44%, 0.42% |
| release-local-4000 | 1,674,197 | 438,410 | 1,236,083 | 408,250 | 1,480,584 | 0.45%, 0.44% |
| release-local-5000 | 2,109,854 | 551,957 | 1,558,210 | 505,748 | 1,808,203 | 0.48%, 0.44% |
| release-local-7000 | 2,992,641 | 783,941 | 2,209,042 | 695,570 | 2,406,162 | 0.51%, 0.43% |
| benchmark-4000, for comparison | 1,683,481 | next to none | 1,683,662 | 187 | 1,683,761 | 0.51%, 0.44% |
| benchmark-local-3000 | 1,245,070 | 324,200 | 921,143 | 309,610 | 1,131,297 | 0.43%, 0.41% |
| benchmark-local-4000 | 1,680,017 | 437,435 | 1,242,861 | 411,517 | 1,476,032 | 0.45%, 0.45% |
| benchmark-local-5000 | 2,120,373 | 551,610 | 1,569,059 | 511,109 | 1,800,944 | 0.47%, 0.45% |
| benchmark-local-7000 | 3,002,617 | 781,766 | 2,221,165 | 703,165 | 2,381,257 | 0.48%, 0.48% |

"Found" is settlements out of GeoNames' 5,173,487 whose name gives a place within 25 km (`finds.ts`). 1,619,628 of them have a name in their country's script. Every stored name comes back within 25 km and in the right region in all eight files. The false answers are for up to 400,000 real names that were left out, then for 200,000 invented ones.

**What local names cost.** In `release-local-4000` the 438,410 local names take 973 KB, 17.8 bits each, about what a main name takes. That room has to come from somewhere: the file finds 408,250 settlements by local name where `release-4000` finds 203, and 1,236,083 by main name where that finds 1,676,796, which is 26% fewer. Counting either name it finds 12% fewer settlements, because it often has both names of one village. To find as many by main name as `release-4000` does, a file with local names needs about 5.4 MB.

By country, in the release files (main name / local name / either):

| | Settlements | With a local name | release-4000, main only | 3 MB | 4 MB | 5 MB | 7 MB |
|---|---|---|---|---|---|---|---|
| China | 899,882 | 857,340 | 180,803 | 98,613 / 144,591 / 206,408 | 133,144 / 193,058 / 259,993 | 167,940 / 240,384 / 303,969 | 238,324 / 334,174 / 366,338 |
| Japan | 50,767 | 46,773 | 18,254 | 9,941 / 13,000 / 18,821 | 13,416 / 16,770 / 23,082 | 16,987 / 20,348 / 26,467 | 24,031 / 26,346 / 30,568 |
| Taiwan | 16,101 | 15,118 | 3,766 | 2,026 / 2,849 / 4,170 | 2,732 / 3,902 / 5,342 | 3,501 / 4,918 / 6,345 | 4,915 / 6,983 / 7,760 |
| Greece | 14,998 | 13,501 | 6,191 | 3,437 / 3,987 / 6,103 | 4,588 / 5,185 / 7,481 | 5,760 / 6,273 / 8,523 | 8,167 / 8,283 / 9,902 |
| Russia | 192,161 | 166,641 | 52,889 | 28,904 / 27,333 / 46,710 | 39,092 / 36,758 / 58,330 | 49,224 / 45,851 / 67,520 | 69,930 / 64,142 / 79,298 |
| Ukraine | 33,341 | 33,210 | 11,195 | 6,042 / 8,522 / 11,785 | 8,275 / 10,880 / 14,292 | 10,412 / 13,035 / 16,089 | 14,828 / 16,542 / 18,167 |
| Australia | 19,206 | none | 8,604 | 4,648 | 6,312 | 7,977 | 11,391 |
| Canada | 22,173 | none | 8,435 | 4,664 | 6,261 | 7,868 | 10,982 |
| Mexico | 300,295 | none | 71,880 | 39,337 | 52,976 | 66,767 | 94,693 |
| Brazil | 72,385 | none | 21,812 | 12,004 | 16,072 | 20,320 | 28,661 |
| Europe | 943,445 | 252,953 | 372,903 | 203,349 / 49,705 / 236,134 | 275,009 / 65,883 / 310,383 | 346,561 / 81,310 / 380,327 | 491,505 / 111,162 / 510,369 |

Europe is GeoNames' continent, so it has Russia in it. Australia, Canada, Mexico and Brazil have no script of their own to add, so a file with local names finds fewer of their villages than one of the same size without. 

The benchmark files, which lack what cities500 knows:

| | benchmark-4000, main only | 3 MB | 4 MB | 5 MB | 7 MB |
|---|---|---|---|---|---|
| China | 189,703 | 103,838 / 147,712 / 210,475 | 140,023 / 197,402 / 263,494 | 176,924 / 246,387 / 306,540 | 250,681 / 342,493 / 363,252 |
| Japan | 18,640 | 10,161 / 12,971 / 18,669 | 13,737 / 16,709 / 22,775 | 17,401 / 20,177 / 25,883 | 24,549 / 26,044 / 29,429 |
| Taiwan | 3,971 | 2,157 / 3,029 / 4,381 | 2,916 / 4,142 / 5,588 | 3,717 / 5,175 / 6,548 | 5,193 / 7,375 / 7,905 |
| Greece | 5,683 | 3,140 / 3,520 / 5,407 | 4,215 / 4,570 / 6,616 | 5,301 / 5,568 / 7,527 | 7,456 / 7,278 / 8,588 |
| Russia | 54,143 | 29,653 / 27,596 / 46,908 | 40,177 / 36,988 / 58,204 | 50,516 / 46,462 / 67,032 | 71,799 / 64,961 / 77,287 |
| Ukraine | 9,770 | 5,262 / 6,938 / 9,718 | 7,152 / 8,960 / 11,741 | 9,042 / 10,693 / 13,174 | 12,929 / 13,595 / 14,638 |
| Australia | 7,112 | 3,844 | 5,224 | 6,597 | 9,422 |
| Canada | 7,514 | 4,165 | 5,576 | 7,057 | 9,847 |
| Mexico | 69,974 | 38,282 | 51,487 | 65,111 | 92,173 |
| Brazil | 20,954 | 11,545 | 15,484 | 19,532 | 27,540 |
| Europe | 345,358 | 188,247 / 47,757 / 218,452 | 254,558 / 63,329 / 286,244 | 321,237 / 78,609 / 350,323 | 454,899 / 107,609 / 466,227 |

**Real searches, tuning halves, the store asked by itself** (`alone.ts`, and `regional.ts` with `extras/regions/test/score.ts`), looked at after everything above was fixed:

| | release-4000, main only | release-6000, main only | 3 MB | 4 MB | 5 MB | 7 MB |
|---|---|---|---|---|---|---|
| Real searches cities500 can't answer by name (110): right, wrong | 10, 2 | 15, 4 | 8, 1 | 10, 1 | 10, 1 | 15, 1 |
| Texts that are no place (232): answered | 5 | 13 | 4 | 5 | 5 | 7 |
| Regional: Greek towns (25) | 0 | 0 | 8 | 13 | 14 | 20 |
| Greek villages, in Greek (22) | 0 | 0 | 5 | 7 | 9 | 10 |
| Cyrillic, with its region (48) | 0 | 0 | 6 | 9 | 10 | 10 |
| Kana (13) | 0 | 0 | 2 | 3 | 4 | 5 |
| Chinese villages in their county (26) | 0 | 0 | 0 | 0 | 0 | 0 |
| European villages, Latin letters (141) | 42 | 59 | 20 | 30 | 37 | 52 |
| Latin American villages (80, and 38 without postcodes) | 16, 11 | 18, 15 | 7, 7 | 10, 8 | 15, 11 | 16, 14 |
| All regional searches: China 318, Japan 247, Australia 261, Canada 304, Latin America 560, Europe 884 | 9, 2, 38, 56, 76, 119 | 11, 10, 60, 85, 136, 188 | 9, 7, 17, 36, 47, 79 | 15, 10, 29, 45, 58, 111 | 18, 12, 34, 54, 74, 140 | 21, 18, 51, 69, 97, 197 |

These are the `-local` release files unless it says otherwise. The Chinese villages score 0 because those searches write province, county, town and village in one run, which has to be taken apart before asking here.

## How a local name is told from a foreign one

GeoNames lists other names in one column without their language. `local.ts` keeps a name if all its letters fit one of the country's languages in `countryInfo.txt`:

1. **The script.** `Intl.Locale` says which script each language is written in. So Cyrillic names stay out in Finland, where 28,046 settlements have one. Russian counts only where another of the country's languages is Cyrillic too, which keeps it out of the Baltic states, Georgia, Azerbaijan, Moldova and Turkmenistan. Avar in Turkey and Cantonese in China are left out by hand as well.
2. **The letters.** Inside a script, the alphabet decides: й isn't Serbian, ы isn't Bulgarian, گ isn't Arabic. Ukraine, Belarus, Kazakhstan, Kyrgyzstan, Tajikistan, Uzbekistan and Mongolia have Russian in that file beside their own language, so Russian spellings count as local there. For Chinese characters it's the national character sets: GB 2312 for China, Big5 for Taiwan, Hong Kong and Macau, JIS X 0208 for Japan. A character that neither Chinese set has is kept, because rare ones are common in village names, and if nothing passes, any name in Chinese characters does.

What gets through anyway: a foreign spelling made only of shared letters (a Russian name for a Bulgarian village, if it has no ы, э or ё), traditional forms in Japan, and old names. That makes 1.14 names a settlement on the whole, 1.1 in China, 1.5 in Iran and 1.7 in Ukraine, where many have a Ukrainian and a Russian one. **`fold` drops combining marks**, and with them the vowel signs of Thai, Burmese and the Indian scripts and the voicing marks of kana. Names that differ only there count as shared, so they aren't in these files.

What's lost: scripts of languages that `countryInfo.txt` doesn't list, such as Tibetan in China (608 settlements), and Chinese characters for Korean places. I counted what the rule drops in 27 countries and read samples, which led to the last rule and to keeping stretched Arabic letters. Nobody who reads these languages has checked it.

## A second store, from a plain list of names and positions

```sh
node forward/places/list.ts data/yours/list.tsv yours                      # name, lat, lng and, if you have it, region ("DE.01"), best names first
python forward/places/train.py yours 300000 yours minutes=3 d=24           # gpu=A10G is enough. The number may be larger than the list
node forward/places/build.ts yours 100000 data/yours/store.bin model=yours names=999999 km=2 step=0.02
```

`list.ts` folds the names and writes `data/villages/yours.tsv`. A name on several lines stands for its first position. With `names=` everything goes in, whatever the KB say. Without it, build.ts fills the KB with the first names. `open` reads the result like any other file, and one page can have several open.

**It gives back a position, not a place**, so the radius has to suit what you do with it. Tried on the 230,445 guesses in `data/weights/names.tsv` that were written three times or more, or romanised (228,057 different names, those that are already real names not taken out):

| | Size | Nearest place in cities500 is the one guessed for (`nearest.ts`) |
|---|---|---|
| `guesses-20km.bin`, the default radius | 619.6 KB | 20.5% |
| `guesses-2km.bin`, `km=2 step=0.02` | 777.8 KB | 88.2% |
| The same without the letter model | 823.5 KB | |

So use 2 km, and take the nearest place. `sure` means nothing for guesses, because it's worked out for a list of true names. These two files are in `data/villages`, but make your own list if yours differs: the plain list, `guesses-plain.tsv`, came from a one-off script that's gone (the lines with 3 or more in the second column or 1 in the third, most often written first, then by population, with the position and region of the place).

## Main names only

Measured with `measure.ts` on every stored name, on up to 400,000 real names that were left out, and on 200,000 invented ones. GeoNames has 2,898,448 different names of settlements, 2,369,953 of them borne by one settlement. Without what cities500 knows nearby, that's 2,703,762 and 2,242,498.

| Budget, KB | Names, benchmark | Without the letter model | Names, release | Left-out names answered | Invented names answered |
|---|---|---|---|---|---|
| 250 | 82,750 | 73,449 | 82,377 | 0.42% | 0.42% |
| 500 | 180,000 | 155,074 | 179,466 | 0.42% | 0.45% |
| 1000 | 385,868 | 322,584 | 384,311 | 0.42% | 0.45% |
| 2000 | 810,000 | 661,592 | 810,000 | 0.44% | 0.44% |
| 4000 | 1,683,481 | 1,344,455 | 1,676,603 | 0.51% | 0.44% |
| 6000 | 2,549,998 | 2,029,859 | 2,545,328 | 1.22% | 0.94% |

The percentages are for benchmark files, and release files are within 0.1 of them. Every stored name came back within 25 km and in the right region, except in the 6 MB files. There, 1,145 and 674 shared names (0.04% and 0.03% of all) get a wrong answer from the list of unshared names, which is asked first. Two lists also double the accidental answers.

**That's fixed for files made since 15:35.** All names are now in one list, and a shared one is marked by its first check bit, followed by two more zeros than usual. `benchmark-6000-one-list.bin` and `release-6000-one-list.bin` are the 6 MB files built that way, and all their names come back right:

| 6 MB | Names | Wrong | Left-out names answered | Of those, names with one spelling | Invented names answered |
|---|---|---|---|---|---|
| benchmark | 2,549,998 | 1,145 | 1.22% | 0.77% | 0.94% |
| benchmark, one list | 2,522,507 | 0 | 0.90% | 0.48% | 0.63% |
| release | 2,545,328 | 674 | 1.12% | 0.77% | 0.90% |
| release, one list | 2,530,522 | 0 | 0.79% | 0.47% | 0.58% |

Names with one spelling get 0.47 to 0.48%, which is what the check bits promise. The rest comes from the other spellings `find` tries. Files without shared names, which is every `-local` one, stay at 0.4 to 0.5% in all, so 7 MB is as safe as 4. It's also about the end of them: there are 3,026,285 unshared names for benchmark files and 3,210,394 for release files, and the 7 MB files hold 3,002,617 and 2,992,641.

Reading a file: a stored name takes 0.4 to 0.7 ms, nearly all of it the letter model, and an unknown one 2 microseconds. Opening takes 5 to 13 ms, and 11 to 23 the first time. In memory a file takes its uncompressed size, 4.5 MB for the 4 MB one, plus 1.5 to 2.9 MB (3.3 to 3.8 for `-local` files). That's on Modal's x86 machines in Node 26. `worker.sh` runs it in workerd, where 40,000 look-ups with `benchmark-4000` gave exactly Node's answers. Its memory there wasn't measured, and it hasn't run in a browser.

Check bits, at 4 MB:

| Check bits | Names | Left-out names answered | Invented names answered |
|---|---|---|---|
| 6 | 1,884,285 | 1.74% | 1.68% |
| 7 | 1,773,347 | 0.90% | 0.84% |
| **8** | 1,683,481 | 0.51% | 0.44% |
| 10 | 1,515,020 | 0.18% | 0.13% |
| 12 | 1,376,636 | 0.10% | 0.05% |

The other spellings `find` tries set a floor. At 8 bits, the 97% of left-out names that have none get an answer in 0.40% of cases, just what the bits promise. The 3% that do ("st maria", which is also asked as "sankt maria") get one in 4.1%, mostly because a different village has that spelling.

**Names cities500 has.** Asked for 200,000 other names of cities500 places from `data/train`, `benchmark-4000` answers 1.76%, and 0.01% within 25 km of the place. So it gives away next to nothing on the benchmark, but where the main package fails on such a name, a village far away may answer instead. The dev half's invented names get answers in 1.9% of cases at 4 MB, most of them because a real village has that name: with 12 check bits it's still 1.4%.

**Real searches, tuning half**, looked at once, at 15:15, after everything above was fixed (`alone.ts`). The module gets the whole search, then what's before the first comma. "New" are the 110 of 441 for which cities500 has no place by the name in the search, street addresses included.

| File | New: right, wrong | The other 331: right, wrong | Not a place (232): answered |
|---|---|---|---|
| benchmark-1000 | 4, 1 | 0, 2 | 0 |
| benchmark-2000 | 8, 3 | 0, 3 | 3 |
| benchmark-4000 | 10, 2 | 0, 2 | 6 |
| benchmark-6000 | 16, 5 | 0, 6 | 16 |
| release-1000 | 4, 1 | 18, 0 | 1 |
| release-2000 | 8, 3 | 35, 3 | 4 |
| release-4000 | 10, 2 | 74, 1 | 5 |
| release-6000 | 15, 4 | 166, 8 | 13 |

**A release file spends about 7% of its names on places cities500 has.** The task asked for everything, so they're in. If the main package always answers those itself, building from `benchmark.tsv`'s names should fit about 110,000 more new villages at 4 MB (worked out from the 7%, not built). The files `benchmark-*` are exactly that.

## How it works

1. `prepare.ts` lists every settlement name in the order PLAN.md fixes: names with one bearer, then shared ones, each in the order of a fixed hash. Abandoned, destroyed and historical places stay out. With `local`, names in the country's script are in the same draw as main names, so a village can have none, one or both of its names in a file.
2. For each region, `cover.ts` finds few discs of 20 km that hold all its settlements, with most in the popular discs. Each disc is then moved to the middle of its settlements, which costs nothing.
3. A name's value is 8 zeros (or a 1 and 9 zeros if it's shared), a Huffman code for its region and one for the disc.
4. `solve.c` finds a string of bits such that each bit of each value is the parity of some of them, chosen by a hash of the name. That takes 0.5% more bits than the values themselves, and no room for the names. A name that isn't stored gives random bits, and passes the 8 zeros once in 256 times.
5. `train.py` learns to tell the region from the spelling. The reader runs it to make a separate Huffman code for each name, so "-ingen" makes German regions cheap. In `-local` files it tells all letters of all scripts apart. It trains on the names that will be stored, and its loss is the size of the file.

The model has to give the same code on every machine, to the last bit. So the reader uses only + - * / there, no `Math.exp`, and `**` only for fixed powers of two. Node (V8) and Bun (JavaScriptCore, as in Safari) gave identical answers to 100,000 names (`engines.ts`). Firefox is untested.

## What was tried

| | Result |
|---|---|
| Letter model | At 4 MB, regions take 4.68 bits a name, where 9.85 without it, for about 0.55 bits of weights. Kept: 25% more names at 4 MB |
| Model with convolutions over the letters | 0.3 to 0.7 bits a name worse once its own size is counted, and slower to train. Dropped |
| Longer letter runs (5 and 6), whole words | No gain. Dropped |
| Twice as many buckets for local scripts | 4.94 bits a name against 4.98 with 65,536. No gain, but the `-local` files have them |
| Pieces of large regions as targets for the model | Saves 0.08 to 0.12 bits a name before counting the discs it cuts in two. Dropped |
| Discs of 22 or 24 km | 1.4% or 2.7% more names, 1.4 or 2.7 km further off. Kept 20, which leaves 5 km for GeoNames and the truth to disagree |
| Region and country from the nearest cities500 place | From the position a file gives: region right for 86.8%, country for 97.3%. Storing the region makes both 100%, and the model needs it anyway |
| Umlauts written out | Of 63,233 settlements with ä, ö or ü, "ae" for "ä" finds 67.5% in the right place and 30.3% in the wrong one (shared names) if every name is stored. With `release-4000`'s names it's 39.1% and 0.0%. Without the extra look-up, 0%. Kept |
| St., Sankt, Saint, Ste, Sainte | The other form finds 49 to 70% in the right place if every name is stored, 35 to 41% with `release-4000`'s. Kept. Both cost 0.037 look-ups for a name on average |
| Hyphenated names written as one word | Not handled. 146,232 settlements have a hyphen, and typed without it 0.3% are found |

## Commands

All through `cloud/run`. Training needs `gpu=A100 cpu=4 memory=24 minutes=12`, building `cpu=32 memory=48 minutes=12`.

```sh
node --max-old-space-size=44000 forward/places/prepare.ts local           # data/villages/{benchmark,release}-local.tsv, 3 minutes, 48 GB. Without `local`, the lists of main names
python forward/places/train.py benchmark-local 2280000 benchmark-local-5000 minutes=6 buckets=131072
node --max-old-space-size=20000 forward/places/build.ts benchmark-local 5000 data/villages/benchmark-local-5000.bin model=benchmark-local-5000
node --max-old-space-size=30000 --expose-gc forward/places/measure.ts benchmark-local data/villages/benchmark-local-5000.bin   # cpu=32 memory=40
node --max-old-space-size=24000 forward/places/finds.ts data/villages/benchmark-local-5000.bin                                 # cpu=32 memory=32

# The older files, of main names only
python forward/places/train.py benchmark 1720000 benchmark-4000 minutes=6 # a few percent more names than will fit
node --max-old-space-size=16000 forward/places/build.ts benchmark 4000 data/villages/benchmark-4000.bin model=benchmark-4000
node --max-old-space-size=24000 --expose-gc forward/places/measure.ts benchmark data/villages/benchmark-4000.bin
```

For another budget, use the model of the next larger size: `build.ts benchmark 3000 out.bin model=benchmark-4000`. It takes the first names in the list, as many as fit in that many KB after brotli. Without `model=` the file opens faster and holds fewer names. `check=10` makes accidental answers about three times rarer, for 10% fewer names. The models are in `data/villages/models`, and were trained with:

| KB | names | options |
|---|---|---|
| 250 | 84,000 | `minutes=3 d=24`, tag `<which>-250-d24` |
| 500 | 180,000 (release 182,000) | `minutes=3 d=24`, tag `<which>-500-d24` |
| 1000 | 390,000 | `minutes=4 d=32`, tag `<which>-1000-d32` |
| 2000 | 810,000 | `minutes=5` |
| 4000 | 1,720,000 | `minutes=6` |
| 6000 | 2,650,000 | `minutes=6` |

`spellings.ts`, `regions.ts`, `engines.ts`, `worker.sh`, `alone.ts`, `regional.ts` and `nearest.ts` produced the other numbers here. For `release-local-5000`, V8 and JavaScriptCore gave the same answers to 100,000 names, and workerd the same as Node to 40,000.

The `-local` models were trained on 1,320,000 names for 3 MB, 1,800,000 for 4, 2,280,000 for 5 and 3,250,000 for 7, from lists made at 15:38. The lists were made again at 15:54 with 5,000 more settlements that have a local name, and the files hold those. That costs a few bits on the new names and nothing else. `train.py` has told scripts apart since 15:35, so retraining an older model gives a slightly different one.

`benchmark-500`, `benchmark-2000` and `release-2000` hold every name their model was trained on, so they end 1 to 13 KB under budget. Training with a few more names would fill them.
