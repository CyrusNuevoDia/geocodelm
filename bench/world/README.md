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

## Running it

`fetch.py` and `companies.py` download, `addresses.py` builds the typed addresses, `draw.py` and `searches.py` handle the Bing searches, and `score.ts` scores. `cloud/try/world.sh` does the last three steps for the typed addresses.
