# World test

Searches and addresses that people typed, from as many countries as we could find, spread by where internet users live. The rules were written before any geocoder was scored on them. Later changes are listed at the end.

## Where the searches come from

| Part | Source | Used for |
| --- | --- | --- |
| Web searches | Bing searches in 93 languages, from [MS MARCO Web Search](https://github.com/microsoft/MS-MARCO-Web-Search) | Scoring only. Nobody reads its misses, and nothing from it reaches the rules, weights or files |
| Hospitals | Hospital, city, state, postcode and country from [ClinicalTrials.gov](https://clinicaltrials.gov/) | Half for tuning, half for scoring |
| Companies | Street addresses from the [Global LEI register](https://www.gleif.org/) (CC0), often in local script | Half for tuning, half for scoring |

The Bing terms allow non-commercial research only. Its text stays in `data/`, which git ignores.

## Picking web searches

1. Bing gives a language and no country, so the draw is by language. Each language gets a share of its speakers online, with the square root taken so that English and Chinese don't fill the test. Within a language the order is a hash of the text.
2. A reader who doesn't see any geocoder's answer goes through them in order and keeps each one that names a place: a town, district, region, country, postcode, address, landmark or station. "Restaurants in Lahore" counts, "Boston Celtics" and "french toast" don't. No list of place names picks them, because such a list would favour the places we already have.
3. The geocoder gets the place part exactly as typed, with its misspellings: "Lahore", not "restaurants in Lahore".

## The right answer

- **Web searches:** two readers name the place independently, with its country and rough position. If they are within 25 km, or within the size of a larger place, that is the truth. Rows where they differ are reported apart, because leaving them out would leave only easy ones. geocodelm, Photon and Nominatim have no say.
- **Hospitals:** the registry's coordinates. Each one is a GeoNames settlement that the registry matched to the city, so this isn't independent of GeoNames, and some are the wrong town.
- **Companies:** the register has no coordinates. The town's come from GeoNames, and an address is left out if its town isn't there or shares its name with another of similar size. That makes this part easier than real life.

## Splitting and scoring

- Typed addresses are split by city and country, never by line, with at most three lines a city. A country with fewer than ten towns is split by address. Countries are drawn by the square root of their internet users.
- The headline weights each country by its internet users. The plain average over searches, and scores by country, script and source, stand beside it.
- The committed build is scored before anything changes. The scoring half of the addresses, and the web searches, are asked once more at the end.
- A country that can't fill its share is reported short, never padded.

## Changes after the first scores

All four came from reading the tuning half. None looks at a geocoder's answer.

- Companies were added, because the hospitals left small countries and local scripts out.
- Hospital coordinates are marked doubtful when they lie outside the typed state, when the city is only a village named like the state, or when a town ten times larger has the same name.
- A company address is marked doubtful when it also names a town of 15,000 or more in the same area. "Bodrum, Muğla" is right in Bodrum too.
- Scores are given with and without the doubtful rows.

- For tuning the router, a third of the tuning towns were kept from it as a check.

## Results, 25 December, with sights

The third time this half was scored. Nothing was tuned on it, and nobody read its misses. "Only one right" counts all rows where the builds of 24 and 25 December differ. How sights work is in [`packs/sights/NOTES.md`](../../packs/sights/NOTES.md).

| | 24 December | 25 December | Clear | Clear, by users | Only one right, 24 : 25 |
| --- | --- | --- | --- | --- | --- |
| Addresses, country named (5,420) | 93.3% | 93.4% | 95.5% | 90.7% | 27 : 31 |
| Addresses, no country (5,420) | 90.0% | 90.3% | 92.3% | 89.7% | 25 : 45 |
| Web searches (2,897) | 78.5% | 82.7% | 84.6% | 84.2% | 15 : 137 |
| Sights in Wikivoyage's guides, name only (6,000) | 14.8% | 31.6% | | 35.2% | 7 : 1,016 |
| The same with their town (6,000) | 46.2% | 57.6% | | 44.3% | 102 : 785 |
| Popular places from Wikidata (12,000) | 45.0% | 78.1% | | 82.6% | 39 : 4,011 |

The last row flatters: `lookups.py` draws those places by page views from the same Wikidata names that the files are built from. It shows how well a search finds what the files hold. The sights from Wikivoyage (`voyage.py`, CC BY-SA, for testing only) are named by other people, and most are obscure.

| Web searches | 24 December | 25 December |
| --- | --- | --- |
| Countries (373) | 92.2% | 92.5% |
| Towns (1,603) | 89.2% | 90.5% |
| Regions (400) | 71.8% | 80.5% |
| Sights, stations, addresses (521) | 41.1% | 53.6% |

The same 500 web searches as below, against the answers the services gave on 24 December:

| | geocodelm | Photon | Nominatim |
| --- | --- | --- | --- |
| All (500) | 413 | 411 | 422 |
| Towns (267) | 243 | 235 | 240 |
| Sights, stations, addresses (99) | 55 | 76 | 66 |
| Regions (71) | 57 | 52 | 57 |
| Countries (63) | 58 | 48 | 59 |

**The target was 422, level with Nominatim, set before the work began. It was missed by 9.** The gap to Nominatim may now be chance (37 to 46 where only one is right, p 0.38), as may the one to Photon (59 to 57, p 0.93). On sights Photon is still clearly ahead (13 to 34, p 0.003).

## Results, 24 December

Right answers in the scoring half. "Clear" leaves out the doubtful rows, and "by users" weighs each country by its internet users. "Only one right" counts all rows where the two builds differ.

| | Before | After | After, clear | After, clear, by users | Only one right, before : after |
| --- | --- | --- | --- | --- | --- |
| Addresses, country named (5,420) | 90.0% | 93.3% | 95.3% | 90.7% | 1 : 182 |
| Addresses, no country (5,420) | 87.5% | 90.0% | 91.9% | 89.4% | 10 : 141 |
| Web searches (2,897) | 78.5% | 78.5% | 80.4% | 79.4% | 1 : 3 |

| Web searches | Right |
| --- | --- |
| Countries | 92.2% (344 of 373) |
| Towns | 89.2% (1,430 of 1,603) |
| Regions | 71.8% (287 of 400) |
| Sights, stations, addresses | 41.1% (214 of 521) |

500 of the clear web searches, picked by hash, went to two public services too (`services.ts`):

| | geocodelm | Photon | Nominatim |
| --- | --- | --- | --- |
| All (500) | 388 | 411 | 422 |
| Towns (267) | 240 | 235 | 240 |
| Sights, stations, addresses (99) | 42 | 76 | 66 |
| Regions (71) | 49 | 52 | 57 |
| Countries (63) | 57 | 48 | 59 |

The gap to Nominatim is real (30 to 64 where only one is right, p 0.0006), the one to Photon might be chance (54 to 77, p 0.054).

What to know before quoting them:

- **China looks worse than it is** (75% with the country named). In the tuning half, most of its misses name the county in the address, "Feixi", while the register gives the prefecture's city, "Hefei". Both are correct, and the test only accepts the second.
- **Sights are the largest gap.** A third of them get no answer. GeoNames has at least 31% of the 1,907 landmarks in [GeoQueryCA](https://github.com/Geotagging-Research/GeoQueryCA) (CC BY 4.0). That counts only names that match exactly, so it holds more.
- **Both readers of the web searches are Claude models.** They worked apart and agree on 97% of the rows, but they could share a mistake.
- Fewer than five searches in the scoring half come from each of 44 countries and territories, such as Kiribati, North Korea and Vatican City. Their own scores mean nothing.

## Running it

`fetch.py` and `companies.py` download, `addresses.py` builds the typed addresses, `draw.py` and `searches.py` handle the Bing searches, and `score.ts` scores. `cloud/try/world.sh` does the last three steps for the typed addresses.
