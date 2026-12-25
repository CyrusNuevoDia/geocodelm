# Sights

Landmarks, stations, airports, lakes, parks and schools, and the names of towns and states that the packs don't know: 476,000 places with 2.7 million names, from Wikidata (CC0), picked by page views (QRank, CC0). Results are in [`bench/world/README.md`](../../bench/world/README.md).

## What is stored

| File | Bytes, brotli | What |
| --- | --- | --- |
| behind each pack | up to 569,000 | A country's sights: one name as text, position in steps of 0.002°, views and kind as a byte each, other names as prints of 28 bits |
| `apart/US.bin`, `IN`, `RU` | 497,000 each | The same as a second file |
| `index.bin` | 576,000 | For 331,000 famous names, which countries have them. Loaded with the router |
| `rare.bin` | 323,000 | The same for 166,000 more names, loaded when the first answer is unsure |
| `words.bin` | 47,000 | "Museum", "musée", "博物馆" and other words of kinds, learned from pairs of names, so that they match in any language |

A print recognises a name but can't show it, so an answer always has the stored name, mostly the English one.

## Room

A country's file may be 1,000,000 bytes, and the packs of ten filled it.

- **China, Germany, Thailand and Iran** gave up 250,000 bytes of rare spellings and lost 0.1 point or less.
- **France and Pakistan** gave up 150,000. At 750,000 France loses communes.
- **Mexico and Indonesia** gave up only 45,000, because every byte is a hamlet.
- **The USA, India and Russia** gave up nothing. At 850,000 the USA finds 77% of its small places and not 96%. Beside the full pack only 40,000 bytes were free, and then 28% of popular American sights were found. With a second file it's 65%, though the choice between sight and town was also retrained between those two builds. This is an exception to "one file a country": without `APART` in `build/build.ts` they go back to one.

## Choosing between a sight and a town

`packs/join/sights.ts` weighs every sight that fits against the best town, with a network of 16 units over 29 signals, such as the views, how much of the text the name explains, and whether the town's name is the text. What mattered:

- **What it's trained on.** Trained on Wikivoyage's listings alone it ignored page views, because most of those are obscure, and Stonehenge lost to a Stonehenge in Queensland. `bench/world/lookups.py` draws places by how often people look them up, and popular names that are no place as counterexamples.
- **Towns have to be in it too.** "パリ" gave Barre in Vermont until Paris was among the sights with all its names. `build/unknown.ts` asks the geocoder, without sights, 2.2 million names of towns and states, and 943,000 weren't known.
- **The kind.** Without it "Pudong" was the airport.
- **More units or training don't help** (16, 32 or 64 units: 79.2 to 79.6% on the lookups, where a perfect choice gets 87.2%).
- **Among towns of one name the packs still decide,** and a town goes before the state that has its name.

It costs a little elsewhere: large cities by name alone went from 98.2% to 98.0%, and the added set of nonsense is answered 66 times in 302, not 60. Some of the lost cities are arguable: "Bali" is now Indonesia's island and "Surrey" the English county.

## What it still gets wrong

- "MIT" gives a village in Egypt, and "Heidelberg" in Cyrillic gives the one in South Africa.
- Oceans and other places in no country are left out.
- "南极" (Antarctica) and other names of whole continents aren't found.

## Rebuild

Wikidata's extracts come first (`build/fetch.sh`). Each line needs the one before:

```sh
cloud/run cpu=4 memory=60 minutes=50 -- 'python3 packs/sights/build/kinds.py && python3 packs/sights/build/places.py && python3 packs/sights/build/words.py names && python3 bench/world/lookups.py'
cloud/run cpu=32 memory=140 minutes=50 -- node packs/sights/build/unknown.ts
cloud/run cpu=16 memory=110 minutes=59 -- 'packs/sights/build/room.sh && node --max-old-space-size=60000 packs/sights/build/build.ts'
cloud/run cpu=16 memory=80 minutes=50 -- 'node packs/join/build/ask-sights.ts && python3 packs/join/build/fit-sights.py' && cloud/get data/packs/join-packs/sight-weights.ts && cp data/packs/join-packs/sight-weights.ts packs/join/sight-weights.ts
```

`cloud/try/sight-check.sh` then scores the tuning sets. If the number of signals changes, pad the old weights with zeros before `ask-sights.ts`, because it runs the geocoder.
