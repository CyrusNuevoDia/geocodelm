# geocodelm

geocodelm turns addresses and place names into coordinates, and coordinates into place names. It runs in a browser, in Node or in a Cloudflare Worker, without a geocoding service. It finds towns, districts, postcodes and well-known sights, but not a building by its address.

Each country is one file of at most 1 MB, and the USA, India and Russia have a second one of 0.5 MB for their sights. A small model picks the country, and only the files a search needs are downloaded.

It isn't on npm yet.

## Use

```ts
import { geocode, reverseGeocode } from "geocodelm"

await geocode("San Fransisco CA")
// { name: "San Francisco", region: "California", country: "US", lat: 37.77, lng: -122.4139, confidence: 0.99 }

await geocode("75008", { country: "FR" })                    // when you know the country
await geocode("Springfield", { near: { lat: 42.1, lng: -72.6 } }) // prefers places near a point

await reverseGeocode(35.6595, 139.7005)
// { name: "Shibuya", region: "Tokyo", country: "JP", lat: 35.6595, lng: 139.704, match: "inside" }
```

```ts
function geocode(text: string, options?: { country?: string; near?: { lat: number; lng: number } }): Promise<Place | null>
function reverseGeocode(lat: number, lng: number): Promise<Nearby | null>

type Place = {
  name: string
  region: string | null // a state or province
  country: string // an ISO code, such as "US"
  lat: number // the centre of the place
  lng: number
  confidence: number // 0 to 1
}

type Nearby = Omit<Place, "confidence"> & {
  match: "inside" | "near" | "region" // inside the place, within 30 km of it, or only in its region
}
```

- `geocode` returns null when nothing is likely enough: a confidence under 0.2, or under 0.05 if you name the country.
- `reverseGeocode` returns null at sea.
- Files load on the first call that needs them. Calls at the same time share a download, and a failed one is tried again by the next call.

**Name the country when you know it.** It's more accurate, downloads less, and is the only reliable way to look up a bare postcode.

## Accuracy

An answer is right if it's within 25 km of the true place, or within the place's own size if that's larger.

| Unseen searches | Country named | Not named |
| --- | --- | --- |
| Street addresses, average of 37 countries | 98.0% | 96.2% |
| The same, counting each town once | 95.9% | 92.1% |
| Names, addresses and postcodes from public lists, 16,398 searches | 98.5% | 96.8% |

The street addresses are the harder test, because their source isn't in the files. With the country named:

| Country | Right | Country | Right |
| --- | --- | --- | --- |
| Japan | 100% | Canada | 97.9% |
| Australia | 99.6% | USA | 97.7% |
| France | 99.6% | Mexico | 95.6% |
| Germany | 98.3% | Brazil | 93.5% |

Both tables were scored on 24 December, before sights were added. On our tuning searches the scores have moved by 0.2 points or less since. China, India and the UK have no addresses in this test.

**Around the world.** A [second test](bench/world/README.md) covers searches with a clear right answer. "By users" weighs each country by how many people are online there, so India and China count most. "Before" is without sights. This was the third time the test was scored, and nothing was tuned on it:

| Unseen searches | By users, before | By users, now | All searches alike, now |
| --- | --- | --- | --- |
| Addresses from 225 countries and territories, country named (5,200) | 90.7% | 90.7% | 95.5% |
| The same, country not named | 89.4% | 89.7% | 92.3% |
| Places in Bing searches from 136 countries (2,812) | 79.4% | 84.2% | 84.6% |

In the Bing searches it finds 92% of countries, 91% of towns and 80% of regions, but 54% of sights and other single places (41% before).

On 500 of those Bing searches geocodelm got 413 right (388 before), [Photon](https://photon.komoot.io/) 411 and [Nominatim](https://nominatim.org/) 422. Those gaps could be chance. On sights the servers are still ahead: 55 of 99 against 76 and 66.

On 1,393 older real searches kept out of tuning, many of them French, geocodelm got 1,302 right, Photon 1,198 and Nominatim 1,015. On plain city names the three are level.

## Downloads

| First answer | Download, gzip |
| --- | --- |
| Country named: Netherlands, Japan, USA | 0.4 MB, 1.2 MB, 1.2 MB |
| Country not named, and the router is sure | about 2.9 MB |
| Country not named, and it isn't | 4.5 MB or more |
| "San Fransisco CA": opens the USA and India, with the sights of both | 4.9 MB |
| `reverseGeocode`, any point | about 5 MB, once |

Every file is under 1,000,000 bytes with brotli, and all countries together are 47 MB. Chromium can't unpack brotli from JavaScript, so browsers get gzip, where the 14 largest reach 1.0 to 1.14 MB.

After loading, an answer takes a few milliseconds.

## In a Cloudflare Worker

The country files are too big to bundle, so the Worker needs to know where they are. Set `GEOCODELM` to one of these:

- An assets binding for the package's folder: `"assets": { "directory": "./node_modules/geocodelm/files", "binding": "GEOCODELM" }`
- The address where you serve the folder: `"vars": { "GEOCODELM": "https://example.com/geocodelm/files" }`

Both work in `workerd`, the open-source runtime behind Workers. Nothing has run on Cloudflare itself yet.

- **CPU:** opening a country file takes 15 to 480 ms, which is over the free plan's 10 ms.
- **Memory:** a Worker is stopped at 128 MB. A mix of searches from all over the world peaked at about 180 MB, so give the country where you can.

## Limits

- **It answers some text that isn't a place.** About one in five texts that name no place gets an answer. Check `confidence` if your input is messy.
- **Bare postcodes without a country** are usually wrong, because the same digits exist in many countries.
- **Smaller sights are missing.** Each country has room for its best-known ones only. Of the sights in Wikivoyage's guides it finds 32% by name alone.
- **Neighbours that share town names** are hard to tell apart. Serbian addresses without a country are the worst case.
- **China, India, Indonesia, Mexico, Russia and the USA don't fit whole** in 1 MB, so their smallest villages are missing.
- **Most small countries are barely tested.** We have addresses to test 37 countries, and only a few searches or none for the rest.

## Data and licences

- Place names: [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). You must credit GeoNames.
- Sights and further names: [Wikidata](https://www.wikidata.org/), CC0, ranked by page views with [QRank](https://qrank.toolforge.org/), CC0.
- Borders in `reverseGeocode`: [Overture Maps Foundation](https://overturemaps.org/), including © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/). The ODbL asks you to share changes to the data under the same licence.
- Overture's address data was used for testing only. None of it is in the files.

## This repository

| Folder | What it holds |
| --- | --- |
| [`packs/`](packs/NOTES.md) | `geocode()`: the country files, router, sights, and how they're joined |
| `reverse/final2/` | The map behind `reverseGeocode()`, in four sizes (built from `reverse/final/` and `reverse/labels/`) |
| `forward/final/` | One file for the whole world, in four sizes. The 2 MB one is the fallback (built from `forward/{both,encoder,table,places,lab}`) |
| [`bench/`](bench/README.md) | The tests |
| `page/` | The page that explains and demonstrates it |
| `cloud/` | Modal job runner (`cloud/run`, `cloud/get`) |
| [`PLAN.md`](PLAN.md) | The log of decisions and results |

Everything heavy runs on [Modal](https://modal.com) through `cloud/run`. To build the package from the finished files:

```sh
cloud/run cpu=16 memory=32 minutes=4 -- node packs/join/build/build.ts
```
