# Postcode test

Judges any module that exports `open(bytes)` with `find(text, { near, country })`. It was written before the module it judges.

```sh
cloud/run minutes=5 -- 'node extras/postcodes/test/score.ts <module>'
```

- `<module>` is a folder (its `dist/index.js`, `index.ts` or `index.js`) or a file. `open` and `find` may be async.
- The bytes come from `--data=<file>`, or from the one `.bin`, `.br` or `.gz` file beside the module. `.br` and `.gz` are unpacked first, as a browser does.
- `near` is `{ lat, lng }`.
- `--misses` lists what went wrong in the tuning half, and `--countries` splits the bare codes by country.
- `--held` scores the held half and prints totals only.

`score.ts` runs `build.ts` when `work/` has no cases. After changing `build.ts` or the data, run `node extras/postcodes/test/build.ts`, then check `sha256sum -c frozen.sha256` in this folder. Different hashes are a different test, and scores don't compare across them.

**The held half.** Tune on `work/tuning.jsonl` and `written.tuning.txt`. Don't open `work/held.jsonl` or `written.held.txt`.

## What counts as right

- **Finding a postcode:** the first answer has the right country and lies within 25 km of the truth, the limit `bench` uses. For the file's own codes, the truth is any of the code's rows, or their middle.
- **Staying quiet:** the list is empty.
- **Real code beside other numbers:** every answer has to have read the code, not the house number.
- An answer that breaks the interface (no name, a wrong `kind`, not best first, `start` past `end`) is counted and reported.

The last line, found + quiet - 100, gives 0 to a module that never answers, and at best 0 to one that always does. Each kind counts the same in it, however few cases it has.

| Column | Meaning |
|---|---|
| in file | How many the GeoNames file can answer at all. It's the ceiling for any module built on that file. |
| close | Within 10 km, or 2 km for bare codes. Read this one for packing errors, because a neighbouring code is often within 25 km. |
| town | The first answer's name is the town the source gives, or one of the file's names for that code. |
| read | `start` and `end` cover the code. For the UK the outward half is enough, for Canada the first three characters. A prefix such as `D-` may be in or out. |

## The cases

| Part | Source | Tuning | Held | Truth from |
|---|---|---|---|---|
| 1. Addresses, asked three ways: in full, code alone with the country, code with town | [geocoder-tester](https://github.com/geocoders/geocoder-tester) and [Pelias](https://github.com/pelias/acceptance-tests), from `data/outside/full` | 2,649 | 7,515 | Their coordinates, or their town |
| 2. Bare codes, up to 24 from each of the 124 countries, plus CEDEX codes | The GeoNames postcode file | 4,284 | 4,112 | **The same file** |
| 2. Well-known codes and codes beside other numbers | Written by hand, plus Pelias's bare codes | 68 | 56 | General knowledge, and Pelias |
| 3. Prices, years, dates, phone numbers, order codes, rooms, versions, quantities | 427 sentences by hand, in 34 languages, asked with and without the country | 432 | 422 | By hand |
| 3. Codes that fit the pattern but aren't in the file | Made by hash, 8 in each of 16 countries whose list is close to whole | 66 | 62 | The GeoNames file |

- **Regional French files** ask for each address with its town, with its postcode, and bare beside a `lat` and `lon`. Joined on house number and street, they give all three. The full address is put together from those parts, not quoted. `lat` and `lon` are meant as the middle of the search, but they are the address's own point: 97.3% of 2,349 lie within 5 km of the town the file names, the same as for the coordinates marked as expected (97.1% of 1,517).
- **Left out:** the misspelt Paris addresses, which copy the plain ones, the YAML files, and half-typed codes such as 9021.
- **One case per code**, and per code and town, so Lille isn't asked dozens of times.
- **The halves** use the hash rule in `bench/cases.ts`, on the original search. A French address is held if any of its searches is, so about 30% of part 1 is for tuning. Codes from the file go by a hash of country and code, so one code never sits in both halves of part 2. In part 1 a code can, in different addresses, but no question is asked in both.
- **After the first runs** of the stand-ins, and before any real module, the tuning half showed post box and house numbers read as postcodes. That was fixed in `build.ts`, for both halves.
- **Ends of UK, Canadian, Irish, Maltese and Dutch codes and ZIP+4** are invented, because the file doesn't have them.

**The likeliest country** follows a rule fixed before any score. A country named by a prefix or a word wins (D-10115, CEP, 〒), then one whose own punctuation this is (100-0001, 111 29), then the most populous.

## Lopsided

- **Part 1 is French:** 4,465 of 4,588 addresses, and 1,810 of those come from two files about Nord-Pas-de-Calais. The rest are 37 German, 26 American, 24 Italian and 36 from ten other countries, so the "elsewhere" rows can't tell two good modules apart. France has rows of its own for that reason.
- **Part 2 counts countries the same,** so Andorra weighs almost as much as India. Portugal, the UAE, Japan and Singapore would otherwise be most of it.
- **Part 3 sentences** are ours, short, and use numbers picked to be real codes somewhere. Real text has fewer such numbers, so the false alarm rate here is worse than in use.

## What it can't show

- **Whether the bare codes are true.** Their truth is the file the module is built from, so they show only that the index was packed and read correctly. Errors in GeoNames pass unseen.
- **How well codes outside France work in real addresses.** There are too few.
- **What people mean by "90210" alone.** The rule is a convention, and the baseline below follows its last step, so its 91.4 there is circular.
- **Full Brazilian codes.** The file has one code a town, 5,525 in all. 01310-100, on São Paulo's Avenida Paulista, isn't in it.
- **Some truths are a town's, not the address's.** Where a source gives no coordinates, any town of that name in the country will do. Two that we'd have placed wrongly are left out by name. The held half could hold others.
- **Missing codes.** "Isn't in the file" stands for "doesn't exist". A new or private code would be wrongly counted.

## Baseline

On the tuning half. `standins/plain.ts` takes the longest run of words that is a code in the raw file, in the most populous country that has it. It keeps to the country it's given and ignores `near`.

| Kind | Right | 95% range | Cases |
|---|---|---|---|
| Full address, France | 12.5 | 10.8 to 14.5 | 1,252 |
| Address's code alone, country given, France | 100.0 | 99.1 to 100.0 | 448 |
| Code and town, France | 14.2 | 12.0 to 16.6 | 855 |
| Full address, elsewhere | 35.3 | 21.5 to 52.1 | 34 |
| Address's code alone, country given, elsewhere | 96.7 | 83.3 to 99.4 | 30 |
| Code and town, elsewhere | 36.7 | 21.9 to 54.5 | 30 |
| Well-known code, typed by hand | 57.8 | 43.3 to 71.0 | 45 |
| Bare code, country given | 98.5 | 97.6 to 99.0 | 1,166 |
| Bare code, nearby point given | 32.3 | 29.7 to 35.1 | 1,166 |
| Bare code, nothing given: any real use | 88.2 | 86.3 to 90.0 | 1,156 |
| Bare code, nothing given: the likeliest country | 91.4 | 89.2 to 93.2 | 755 |
| CEDEX code, country given | 100.0 | 91.4 to 100.0 | 41 |
| Real code beside other numbers | 17.4 | 7.0 to 37.1 | 23 |
| **Mean, finding** | **60.1** | | |
| Quiet: the seven kinds of text without a code | 2.6 to 10.7 | | 216 |
| Quiet: the same sentences, country given | 64.4 | 57.8 to 70.4 | 216 |
| Quiet: fits the pattern but isn't in the file | 100.0 | 94.5 to 100.0 | 66 |
| **Mean, quiet** | **22.4** | | |
| **Found + quiet - 100** | **-17.5** | | |

`standins/perfect.ts` reads its answers out of the test and gets 100.0. It shows that the scorer accepts a right answer, and nothing about whether the truths are right. `standins/empty.ts` never answers and gets 0.0. `standins/shifted.ts` is the baseline with every code moved by one row: on bare codes with the country given, `close` falls from 98.5 to 29.0, while the 25 km score only falls to 75.0.
