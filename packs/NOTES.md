# Country packs

`geocode()` finds the place a text names. Each country is one file of at most 1,000,000 bytes after brotli: a "pack" of its towns, and behind it its best-known sights ([`packs/sights`](sights/NOTES.md)). The sights of the USA, India and Russia are a second file. A router of 995 KB picks the country when the caller doesn't say it. The two scores of addresses below are of 24 December 2026, on rows kept from the builders, before sights were added and just before the last repairs, see "The final build" in [`PLAN.md`](../PLAN.md). Everything else on this page was measured on 25 December, with sights.

- **Country given:** 98.0% of addresses land within 25 km, mean over 37 countries, and 95.9% if each town counts once. Iceland (87.5), Greenland (90.0), Estonia (92.0), Serbia (92.7) and Brazil (93.5, before its postcodes were repaired) are the weakest. Most countries have no test.
- **Country not given:** 96.2% and 92.1%. The router costs most between neighbours that share town names: Serbia falls to 73.8, New Zealand to 85.8.
- **Against the package for the whole world** (10 MB, `forward/both/10mb`), country not given: 97.2% against 54.7% on the regional searches. On `bench/score.ts dev`, which asks for cities by their names in many languages and with typos, the packs lose: 87.9 (88.3 before sights), which is 7.0 points (6.2 to 7.8) below the 10 MB package.

## Use

```ts
import { geocode, reverseGeocode } from "geocodelm"

await geocode("Rua Augusta 100, Lisboa")                  // Place | null
await geocode("San José", { near: { lat: 9.9, lng: -84 } })
await geocode("75008", { country: "FR" })                 // an ISO code; the router isn't loaded
await reverseGeocode(35.6595, 139.7005)                    // Nearby | null, see the README

type Place = { name: string; region: string | null; country: string; lat: number; lng: number; confidence: number }
```

The first call loads what it needs and later calls reuse it. Calls at the same moment share a load, and a load that failed is tried again by the next call. Answers under a confidence of 0.2 are null, or under 0.05 with a country given. So are text over 300 characters and positions, phone numbers and dates typed as numbers alone (without a country). Wrong arguments reject with a TypeError.

**When a pack can't be loaded**, the package for the whole world answers instead (`forward/final/2mb`, 1.9 MB). It knows towns, so expect the town and not the district or postcode. With a country given, its answer only counts when it lies in that country. If nothing can be loaded, the call rejects.

**Browsers and Node** need no setup: each file is a `new URL(..., import.meta.url)`, which Vite and webpack are meant to copy along. I haven't built an app with either of them.

**Cloudflare Workers** can't hold the packs in the script, so they need the setting `GEOCODELM`:

1. An assets binding on the package's folder: `"assets": { "directory": "./node_modules/geocodelm/files", "binding": "GEOCODELM" }`
2. The address where you serve `files/`: `"vars": { "GEOCODELM": "https://example.com/geocodelm/files" }`
3. For a Worker that has assets already, copy `files/` among them and name the folder: `"vars": { "GEOCODELM": "/geocodelm/" }`, with the binding called `ASSETS`. **Not tested.**

1 and 2 ran in `workerd` (1 through a disk service, not Cloudflare's own assets), with the same 316 answers as Node and Chromium. Nothing ran on Cloudflare itself. Opening a pack takes 15 to 480 ms of CPU, which is over the 10 ms of the free plan.

## Costs

Files are packed twice, as brotli and gzip. Chromium 161 can't unpack brotli itself, so browsers get gzip, where 14 files go over 1,000,000 bytes (CN DE ES FR GB ID IN IT JP MX PL RU UA US, France most with 1,142,333). All countries with their sights are 46.7 MB as brotli.

| First answer in Chromium, 20 Mbit/s | Download | Time |
|---|---|---|
| Netherlands given | 420 KB | 0.4 s |
| Portugal given | 539 KB | 0.5 s |
| Japan given | 1,168 KB | 0.9 s |
| USA given (with Puerto Rico) | 1,200 KB | 0.8 s |
| China given | 1,174 KB | 0.9 s |
| not given, router sure of France | 2,923 KB | 1.7 s |
| not given, router unsure (3 packs) | 4,451 KB | 2.4 s |

Before sights these were 149 KB for the Netherlands, 502 KB for Japan and 2,269 KB for France without a country. The index of famous names (576 KB) comes with the router, and the 323 KB for the rest only when the first answer is unsure.

Searches drawn from all countries by population, as gzip: 4.0 MB after one, 15.3 MB after 10, 31.1 MB after 50. Someone who searches the whole world should use a world package instead. With everything loaded, an answer takes 3 ms (median) and 23 ms (95% point) in Node.

A Worker holds 50 MB with ten countries open (US GB CA AU DE FR ES IT NL BR), and lets go of the least used beyond that. **The peak reached 181 MB** in a run of mixed searches without a country, before memory was collected (161 MB without sights). Cloudflare stops a Worker at 128 MB, so mixed worldwide use may be stopped there. With the country given it reached 95 MB over ten countries, and 118 MB when the ten largest followed.

## Rebuild

From the finished packs in `packs/dist` and the router in `packs/router/dist`:

```sh
cloud/run cpu=16 memory=56 minutes=10 note=packs -- packs/join/build/all.sh scores
```

This writes `packs/join/dist` (the package), all scores below and the table. `all.sh costs` measures the costs above. After a new router, see [`packs/join/NOTES.md`](join/NOTES.md). How the packs themselves are made is in `packs/engine/NOTES.md` and `packs/rules/*/NOTES.md`.

## What it gets wrong

- **Texts that name no place:** 16.3% of the added set of `bench/blanks.ts` are answered above its cut-off of 0.4, as many as with the 10 MB world package. As it ships, with a cut-off of 0.2, 96 of 512 are answered on the other half (`cloud/try/nonsense.ts`), and 91 before sights. "Audi 80331", "Password 90210" and "1024 MB" find a town with a confidence of 0.2 to 0.5, "Client 75008" gives Paris at 0.68, "241105" gives Wuhu at 0.92.
- **Postcodes without a country:** 32% of ZIP codes typed alone are right. The same digits exist in many countries, and nothing tells them apart. Give the country.
- **Large cities by name alone:** 98.0% of the 3,000 largest, and this flatters, because the names of cities over 100,000 come from the same file as the test. The world package alone gets 99.1% (the coordinator's figure). "Guadalupe" gives Guadeloupe, "Stavropol" Tolyatti (its old name) and "Kita" Quito.
- **States of the USA and Canada as country hints:** "Melbourne QC" still gives Australia.
- **The cut at 0.2 with a country given** was added because junk was answered. It costs right answers: 98.8 to 98.5% on the regional searches, 99.2 to 98.9% of addresses, 97.6 to 96.8% by town. The confidences of some packs are too low, New Zealand's, Serbia's, Estonia's and Greenland's most.
- **Belgium** scores 63.4% with the country given and 93.1% without, on 101 searches. I haven't found out why.
- **"San Juan" with `country: "US"`** gives the town in Texas. "San Juan, PR" is right.

## Countries

Size is after brotli. "Searches" are those of `extras/regions/test` and `bench/outside.ts`, and the packs and the router were tuned on many of them, so these two columns flatter. "Addresses" are Overture's, 300 a country, which nothing was tuned on directly. Empty means under 20 searches or no addresses.

| Country | KB | Searches | Given | Not given | Addresses, given | Not given |
|---|---|---|---|---|---|---|
| JP Japan | 999 | 1584 | 98.8 | 97.9 | 100.0 | 99.7 |
| FR France | 997 | 5598 | 97.2 | 96.0 | 99.3 | 99.7 |
| MX Mexico | 997 | 1225 | 96.2 | 95.5 | 98.0 | 97.0 |
| RU Russia | 997 | 116 | 88.8 | 89.7 |  |  |
| ID Indonesia | 997 | 22 | 72.7 | 68.2 |  |  |
| IN India | 996 | 41 | 95.1 | 97.6 |  |  |
| US United States | 996 | 2526 | 96.0 | 92.9 | 99.3 | 99.3 |
| DE Germany | 995 | 1538 | 98.2 | 97.5 | 98.7 | 98.3 |
| IT Italy | 994 | 1149 | 99.4 | 98.0 | 100.0 | 99.7 |
| GB United Kingdom | 994 | 1227 | 99.8 | 97.7 |  |  |
| ES Spain | 991 | 1239 | 99.6 | 97.7 | 99.3 | 97.3 |
| CN China | 986 | 1408 | 96.3 | 96.4 |  |  |
| PL Poland | 981 | 129 | 100.0 | 98.4 | 99.3 | 98.7 |
| UA Ukraine | 941 | 39 | 97.4 | 92.3 |  |  |
| PK Pakistan | 923 | 20 | 100.0 | 100.0 |  |  |
| IR Iran | 909 | 31 | 100.0 | 100.0 |  |  |
| TR Türkiye | 835 | 40 | 100.0 | 97.5 |  |  |
| BR Brazil | 756 | 1259 | 99.0 | 98.4 | 97.0 | 96.3 |
| CA Canada | 724 | 1208 | 98.0 | 93.9 | 99.3 | 97.7 |
| PE Peru | 706 | 58 | 100.0 | 100.0 |  |  |
| PH Philippines | 522 | 23 | 100.0 | 95.7 |  |  |
| AU Australia | 513 | 1524 | 97.9 | 97.4 | 99.7 | 99.7 |
| FI Finland | 466 | 37 | 100.0 | 97.3 | 99.3 | 97.7 |
| SE Sweden | 413 | 60 | 98.3 | 88.3 |  |  |
| GR Greece | 408 | 69 | 98.6 | 98.6 |  |  |
| CZ Czechia | 405 | 34 | 100.0 | 97.1 | 100.0 | 100.0 |
| PT Portugal | 404 | 31 | 100.0 | 93.5 | 100.0 | 100.0 |
| AT Austria | 401 | 33 | 100.0 | 100.0 | 100.0 | 97.7 |
| RO Romania | 378 | 28 | 100.0 | 100.0 |  |  |
| CH Switzerland | 368 | 43 | 97.7 | 86.0 | 100.0 | 94.3 |
| AR Argentina | 351 | 83 | 97.6 | 95.2 |  |  |
| BG Bulgaria | 315 | 29 | 100.0 | 100.0 |  |  |
| TW Taiwan | 302 | 31 | 100.0 | 93.5 | 100.0 | 99.3 |
| NL Netherlands | 299 | 49 | 100.0 | 100.0 | 100.0 | 99.7 |
| CO Colombia | 277 | 60 | 100.0 | 95.0 | 99.7 | 99.3 |
| BE Belgium | 272 | 101 | 71.3 | 94.1 | 99.3 | 99.3 |
| NO Norway | 268 | 48 | 100.0 | 97.9 | 99.3 | 98.3 |
| HU Hungary | 263 | 33 | 100.0 | 100.0 |  |  |
| CD Congo - Kinshasa | 233 | 21 | 100.0 | 95.2 |  |  |
| EE Estonia | 197 | 22 | 100.0 | 100.0 | 95.7 | 95.3 |
| RS Serbia | 195 | 21 | 100.0 | 100.0 | 95.3 | 75.3 |
| ZA South Africa | 194 | 31 | 96.8 | 87.1 |  |  |
| HR Croatia | 189 | 32 | 100.0 | 100.0 | 99.7 | 97.0 |
| SI Slovenia | 183 | 26 | 100.0 | 96.2 | 100.0 | 100.0 |
| SK Slovakia | 181 | 35 | 97.1 | 100.0 | 99.7 | 98.3 |
| VE Venezuela | 172 | 34 | 97.1 | 94.1 |  |  |
| NZ New Zealand | 141 | 27 | 100.0 | 92.6 | 97.3 | 88.7 |
| DK Denmark | 139 | 32 | 96.9 | 96.9 | 100.0 | 98.7 |
| CL Chile | 135 | 22 | 100.0 | 100.0 | 98.3 | 98.7 |
| HK Hong Kong SAR China | 126 | 17 |  |  | 97.7 | 98.3 |
| GT Guatemala | 122 | 23 | 95.7 | 95.7 |  |  |
| EC Ecuador | 119 | 33 | 100.0 | 100.0 |  |  |
| CU Cuba | 117 | 21 | 100.0 | 100.0 |  |  |
| CR Costa Rica | 56 | 36 | 88.9 | 86.1 |  |  |
| UY Uruguay | 43 | 14 |  |  | 98.0 | 95.3 |
| PR Puerto Rico | 42 | 129 | 98.4 | 96.9 |  |  |
| IS Iceland | 41 | 11 |  |  | 99.7 | 99.3 |
| LU Luxembourg | 35 | 11 |  |  | 100.0 | 92.0 |
| GL Greenland | 24 | 10 |  |  | 100.0 | 99.0 |
| PF French Polynesia | 17 | 2 |  |  | 100.0 | 100.0 |
| FO Faroe Islands | 14 | 9 |  |  | 100.0 | 99.3 |
| LI Liechtenstein | 10 | 0 |  |  | 100.0 | 100.0 |

Under 20 searches, so without a score (KB): TH 870, YE 771, AF 634, KP 541, AE 541, MA 482, KR 454, IQ 450, NP 439, LT 435, VN 434, MM 431, NG 410, BD 401, EG 296, SY 295, BY 290, DZ 267, KZ 257, AZ 251, MY 251, LK 245, MG 231, IE 208, BO 204, IL 202, KH 176, BA 174, LV 169, GE 168, PY 151, MZ 140, DO 134, GH 133, ET 129, AO 128, ML 126, UZ 125, SA 124, UG 119, AM 116, CM 111, CI 111, SN 109, TN 107, PA 106, LA 105, SG 105, AL 105, OM 103, NE 103, SD 101, TZ 101, PG 101, LB 99, TD 99, KE 99, HN 89, ZM 86, BF 84, MD 79, HT 78, MR 75, MK 74, PS 71, SL 70, MN 69, KG 67, RW 65, TJ 65, LR 65, JO 60, GN 59, MW 58, SO 55, AQ 53, XK 52, BI 50, ME 49, CY 48, CF 48, CG 47, SV 47, SS 46, BJ 45, LY 44, NI 44, TM 44, NA 39, JM 39, TG 38, GA 33, SB 32, MT 32, ZW 32, TL 31, GW 31, CV 30, FJ 27, BW 26, ER 24, GM 23, VU 20, GQ 20, QA 20, BS 17, GY 16, SC 15, KW 15, GP 15, RE 15, BT 15, MU 15, FM 14, NC 14, SR 14, MQ 14, BH 13, MV 13, LS 13, PW 13, BZ 12, BN 12, GF 12, VI 11, AX 11, TT 11, WS 11, SZ 11, MO 11, ST 10, VA 10, DJ 10, LC 10, KM 9, KI 9, MH 9, AD 9, SM 9, SJ 8, BB 8, GS 8, GG 8, NR 7, MC 7, MP 7, IM 7, SH 7, AG 7, GU 7, TO 7, VC 7, AS 7, UM 7, KN 6, GD 6, EH 6, DM 6, YT 6, WF 6, VG 5, GI 5, IO 5, TF 5, CK 5, BQ 5, TV 5, JE 5, BM 5, FK 5, KY 5, PM 4, CW 4, AW 4, AI 4, TC 4, CX 4, CC 4, PN 4, HM 3, NF 3, TK 3, MF 3, MS 3, SX 3, BL 2, NU 2, BV 2.
