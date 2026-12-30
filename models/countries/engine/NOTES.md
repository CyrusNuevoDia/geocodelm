# The pack engine

One builder, one format and one reader for every country but China, Taiwan, Hong Kong, Macau, Japan and Korea, whose packs `openPack` hands to `models/countries/rules/asia/open.ts`. All 250 countries have a pack in `models/countries/dist`, none over 1,000,000 bytes after brotli, 35.2 MB together. The 139 without an engineer were built here, with `defaults.ts` for rules.

Told the country, the packs find 98.9% of the 16,193 tuning searches of `evals/countries/test`, and 99.2% by address and 97.6% by town in `evals/countries/judge`. **Three things fall short.** Opening a large pack takes 50 to 125 ms and not 50 (Japan's 0.2 s, China's 0.5 s). India and Indonesia get 76% and 80%, mostly because names in foreign scripts didn't fit. And 1 to 8% of texts that name no place get an answer with a confidence of 0.5 or more.

## Writing rules for a country

Put them in `models/countries/rules/<asia|english|latin|europe>/index.ts` and export them by ISO code. The types and their comments are in `models/countries/engine/rules.ts`.

```ts
import type { RulesByCountry } from "../../engine/rules.ts"

export const rules: RulesByCountry = {
  CN: {
    letters: "國国縣县",                                  // both names and searches
    generic: ["shi", "xian", "city", "district"],         // may be there or not, before or after a name
    tails: ["省", "市", "区", "县", "自治区"],             // the same for scripts without spaces
    search: [["\\bprc\\b", "china"]],                     // searches only
    streets: { after: ["lu", "jie", "road"] },            // "Beijing Road" isn't Beijing
    noise: ["no", "room"],
    change(place) {                                       // builder only: add names, or return false to leave a record out
      if (place.kind === "area" && place.level === 1 && place.codes[0] === "22") place.names.push("Peking")
    },
  },
}
```

- **`letters`, `both`, `search`, `generic`, `tails`, `streets` and `noise` are data.** They are stored in the pack and count towards its 1,000,000 bytes, so a pack needs no code of its own and `openPack(bytes)` takes no rules. `change` and `extra` run only while building and may read files on the volume.
- **Text is folded before your patterns see it:** NFKC, lower case, accents removed (kana lose their voicing marks too, so が is か), `ß`=ss `ø`=o `ł`=l `đ`=d `æ`=ae `ı`=i, everything but letters, digits and commas turned into one space. Words in your lists are folded for you, but your `both` patterns are not applied to them: write them as they are after `both`. Patterns are not folded: write them for folded text.
- **Spaces don't matter when a name is looked up.** "shi jia zhuang", "Shijiazhuang" and "SHI JIAZHUANG" are one key, and so are "Saint-Denis" and "saint denis". Don't add such spellings.
- **A letter or two wrong is handled** for words of five letters or more. Don't add misspellings.
- **Names and codes of regions in the postcode file** ("NSW", "New South Wales", "大阪府") are given to the matching GeoNames area automatically.
- **Put short ambiguous words in `noise` or `streets`, not in `generic`**, if they only turn up in street lines.
- What you want from the engine goes in `models/countries/rules/<yours>/WANTS.md`.

## Building and scoring

```sh
node models/countries/engine/build.ts JP out=datasets/packs/<you>/dist    # one or more ISO codes, or all
node models/countries/engine/score.ts packs=datasets/packs/<you>/dist country=JP --misses
```

- `build.ts` reads `datasets/packs/engine/source/<ISO>.tsv` and `<ISO>.post.tsv`, cut from GeoNames' full list and the postcode file by `split.sh`, and picks up `models/countries/rules/*/index.ts` by itself. A small country takes seconds, China 1.5 minutes. It prints one JSON line per country: bytes after brotli, how many settlements fit of how many, and so on. `parts` shows where the bytes go.
- A rules file that doesn't load is skipped with a warning, and `"rules"` in the report says whose rules a pack was built with ("defaults" are those of `defaults.ts`, for countries without an engineer).
- `score.ts` asks each tuning search of its own country's pack. `group=japan`, `country=JP`, `--misses`, `--sources`.
- Each worker process can build a country while others build theirs, but write to your own `out=`.
- `explain.ts <ISO> <search>...` shows the first candidates with their features, `check.ts` opens every pack of a folder, checks its size and asks for the largest cities, `speed.ts` and `runtime.ts` measure Node, workerd and Chromium, `blanks.ts` asks for texts that name no place, `compare.ts` pairs the packs with packages for the whole world, `others.ts` scores the countries without an engineer.
- `fit.ts sure` fits `RANK` and `SURE` in `weights.ts` on the tuning half of `evals/countries/test/rows.ts` without the six East Asian countries. One set of numbers serves all countries. After a change to `FEATURES`, build all, fit, then score.

## What the builder does to the data

- **An area sits where its town is.** An area below the first level moves to the town of the same name inside it (up to 150 km), because people who name a municipality mean its seat.
- **A postcode is named after the town in the postcode file,** as the first, second, third... nearest town of that name within 20 km, or else the nearest (`codeTown`). Packs made before 17:05 lack this and name the nearest; they still open. 94043 is Mountain View and not San Jose.
- **A code that isn't listed** takes the nearest lower one as a guess. A town far from the postcode in the search loses points but can still win.
- **Towns of the postcode file** that GeoNames lacks within 12 km are added.
- **Which area a town is in** takes two bytes, and three in countries with more than 65,536 areas. Only Indonesia has that many. Until 17:05 it had two, and Palembang was given the wrong region and position.

## Results, 24 December 2026, tuning halves only, country given

Settlements that didn't all fit: China, Mexico, Russia, the USA (their engineers' reports have the numbers), Indonesia (81,582 of 310,290) and India (141,249 of 662,881).

| Test | Result | Command |
|---|---|---|
| `evals/countries/test`, 16,193 searches | 98.9% (98.7 to 99.0) | `PACKS=models/countries/dist node evals/countries/test/score.ts models/countries/engine/given.ts --given` |
| `evals/countries/judge`, 37 countries | 99.2% by address, 97.6% by town | `PACKS=models/countries/dist node evals/countries/judge/score.ts models/countries/engine/given.ts --given` |
| Regional test, mean over kinds | China 99.2, Japan 100, Australia 97.9, Canada 98.5, Latin America 98.5, Europe 98.9 | `node models/countries/engine/score.ts packs=models/countries/dist` |
| Countries without an engineer, real searches | 94.0% (91.9 to 95.6) of 620 | `node models/countries/engine/others.ts <ISO>...` |
| The same, names in other scripts, from GeoNames | 80.3% and 82.1% | the same |

`weights.ts` was fitted on the first test, so its 98.9 flatters. Five folds by place gave 98.6 before the last builds. The address judge took no part in the fit, but I read its misses and the rule writers may have too. The held halves haven't been run.

## Not done

- Opening under 50 ms for the largest packs. The time goes into rebuilding names and their hashes. A hash index stored in the pack would avoid that but costs bytes that the full packs don't have.
- Names in foreign scripts for cities in India and Indonesia: after the settlements only 11,368 of 36,364 and 4,971 of 53,700 other names fit. Giving big cities' other names a place before the smallest villages would fix it, against the default pack order.
- `covered` counts letters only, so it is 0 for a bare postcode.
- Coordinates in a search aren't read here.
