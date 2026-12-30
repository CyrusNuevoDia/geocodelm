# Real addresses as an outside judge

66,488 searches in 38 countries, made from a random sample of Overture's 475 million addresses. An answer is right within 25 km of the address itself. Unlike the other tests, neither the towns' names nor their positions come from the lists the packs are built from.

```sh
node evals/countries/judge/score.ts <module or folder> --given [--country=US] [--misses]
```

- The module exports `geocode(text, { country })`, or `open()`. `--given` passes the country, and without it the package has to find the country itself.
- Two samples count apart. **By address:** every address is as likely as any other, so big towns weigh most, as they do in real use. **By town:** one address for each town, so villages weigh as much as cities.
- `10km` is a stricter score. `abroad` is the share answered in another country, `silent` the share with no answer.
- **Tuning half:** 300 searches a country by address and up to 200 by town, for learning what goes wrong. **Sealed half:** 1,000 and up to 500, for the final audit alone (`--sealed`, totals only, sha256 dd1fecbb8a2bc838…). A town is in one half only.

## What it can't show

- It has no China, India, United Kingdom, Ireland, Argentina, Peru, Korea, Russia, Ukraine, Turkey or Greece. Lithuania, Latvia and New Caledonia were left out, because their registers write towns in forms nobody types.
- The searches are written from registers, by rules (`make.ts`). People are messier. 15% are in lower case without commas.
- A name that the sample has twice in one region, more than 50 km apart, is dropped unless a postcode settles it. That needs both to be in the sample, so a few searches still have two fair answers.
- Registers have mistakes in both names and positions. Look at the misses before calling 98% out of reach or a pack at fault.

## Rules

Nothing from these addresses goes into a pack, a router or training data. They were downloaded for testing only. `fetch.py` draws the sample, `make.ts` writes the searches, and both give the same files each time. Don't open `datasets/addresses` directly: use `score.ts`.
