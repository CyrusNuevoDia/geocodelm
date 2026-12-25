# Country packs

`geocode()` finds the place a text names. Each country is one file, a "pack", of at most 1,000,000 bytes after brotli. A router of 980 KB picks the country when the caller doesn't say it. All scores are on tuning halves, 24 December 2026. The held halves and the sealed addresses haven't been asked. After the scores were taken, two small changes went in: a large city's own name now beats a foreign name of a country ("Salvador"), and Korean, Hong Kong, Macau and Taiwanese regions can take other names. The large cities and the addresses were scored again and stayed the same or better; the other scores are from the build before.

- **Country given:** 98.9% of addresses land within 25 km, mean over 37 countries, and 96.8% of the towns count (each town once). 32 of the 37 reach 98%. Serbia (93.0), Estonia (93.7), New Zealand (95.0), Greenland (95.3) and Brazil (96.7) don't. Most countries have no test: 188 of 250 packs have no score.
- **Country not given:** 96.8% and 93.2%. The router costs most between neighbours that share town names: Serbia falls to 68.3, New Zealand to 87.3.
- **Against the package for the whole world** (10 MB, `forward/both/10mb`), country not given: 97.2% against 54.7% on the regional searches. On `bench/score.ts dev`, which asks for cities by their names in many languages and with typos, the packs lose: 88.3, which is 6.5 points (5.8 to 7.3) below the 10 MB package.

## Use

```ts
import { geocode, candidates } from "geocodelm"

await geocode("Rua Augusta 100, Lisboa")                  // Place | null
await geocode("San José", { near: { lat: 9.9, lng: -84 } })
await geocode("75008", { country: "FR" })                 // an ISO code; the router isn't loaded
await candidates("Springfield", { limit: 5 })             // Place[], the first is what geocode gives

type Place = { name: string; region: string | null; country: string; lat: number; lng: number; confidence: number }
```

The first call loads what it needs and later calls reuse it. Calls at the same moment share a load, and a load that failed is tried again by the next call. Answers under a confidence of 0.2 are null, with a country given too. So are text over 300 characters and positions, phone numbers and dates typed as numbers alone (without a country). Wrong arguments reject with a TypeError.

**When a pack can't be loaded**, the package for the whole world answers instead (`forward/final/2mb`, 1.9 MB). It knows towns, so expect the town and not the district or postcode. With a country given, its answer only counts when it lies in that country. If nothing can be loaded, the call rejects.

**Browsers and Node** need no setup: each file is a `new URL(..., import.meta.url)`, which Vite and webpack are meant to copy along. I haven't built an app with either of them.

**Cloudflare Workers** can't hold the packs in the script, so they need the setting `GEOCODELM`:

1. An assets binding on the package's folder: `"assets": { "directory": "./node_modules/geocodelm/files", "binding": "GEOCODELM" }`
2. The address where you serve `files/`: `"vars": { "GEOCODELM": "https://example.com/geocodelm/files" }`
3. For a Worker that has assets already, copy `files/` among them and name the folder: `"vars": { "GEOCODELM": "/geocodelm/" }`, with the binding called `ASSETS`. **Not tested.**

1 and 2 ran in `workerd` (1 through a disk service, not Cloudflare's own assets), with the same 230 answers as Node and Chromium. Nothing ran on Cloudflare itself. Opening a pack takes 15 to 480 ms of CPU, which is over the 10 ms of the free plan.

## Costs

Files are packed twice, as brotli and gzip. Chromium 161 can't unpack brotli itself, so browsers get gzip, where ten packs go over 1,000,000 bytes (CN DE FR ID IN IR MX PK RU US, France most with 1,172,583). All 250 packs are 35.2 MB as brotli.

| First answer in Chromium, 20 Mbit/s | Download | Time |
|---|---|---|
| Netherlands given | 149 KB | 0.3 s |
| Portugal given | 359 KB | 0.4 s |
| Japan given | 502 KB | 0.7 s |
| USA given (with Puerto Rico) | 1,122 KB | 0.8 s |
| China given | 1,122 KB | 1.1 s |
| not given, router sure of France | 2,269 KB | 1.5 s |
| not given, router unsure (3 packs and the world package) | 5,509 KB | 3.7 s |

Searches drawn from all countries by population, as gzip: 3.2 MB after one, 11.8 MB after 10, 23.7 MB after 50. Someone who searches the whole world should use a world package instead. With everything loaded, an answer takes 3 ms (median) and 24 ms (95% point) in Node.

A Worker holds 64 MB with ten countries open (US GB CA AU DE FR ES IT NL BR), and lets go of the least used beyond that. **The peak reached 161 MB** in a run of mixed searches without a country, before memory was collected, and `workerd` as a whole took 474 MB. Cloudflare stops a Worker at 128 MB, so mixed worldwide use may be stopped there. With one or a few countries given I saw 105 MB at most.

## Rebuild

From the finished packs in `packs/dist` and the router in `packs/router/dist`:

```sh
cloud/run cpu=16 memory=56 minutes=10 note=packs -- packs/join/build/all.sh scores
```

This writes `packs/join/dist` (the package), all scores below and the table. `all.sh costs` measures the costs above. After a new router, see [`packs/join/NOTES.md`](join/NOTES.md). How the packs themselves are made is in `packs/engine/NOTES.md` and `packs/rules/*/NOTES.md`.

## What it gets wrong

- **Texts that name no place:** 17.3% of the added set of `bench/blanks.ts` are answered, as many as with the 10 MB world package. "Audi 80331", "Password 90210" and "1024 MB" find a town with a confidence of 0.2 to 0.5, "Client 75008" gives Paris at 0.68, "241105" gives Wuhu at 0.92.
- **Postcodes without a country:** 32% of ZIP codes typed alone are right. The same digits exist in many countries, and nothing tells them apart. Give the country.
- **Large cities by name alone:** 98.3% of the 3,000 largest, and this flatters, because the names of cities over 100,000 come from the same file as the test. The world package alone gets 99.1% (the coordinator's figure). "Guadalupe" gives Guadeloupe, "Stavropol" Tolyatti (its old name) and "Kita" Quito.
- **States of the USA and Canada as country hints:** "Melbourne QC" still gives Australia.
- **The cut at 0.2 with a country given** was added because junk was answered. It costs right answers: 98.8 to 98.5% on the regional searches, 99.2 to 98.9% of addresses, 97.6 to 96.8% by town. The confidences of some packs are too low, New Zealand's, Serbia's, Estonia's and Greenland's most.
- **Belgium** scores 63.4% with the country given and 93.1% without, on 101 searches. I haven't found out why.
- **"San Juan" with `country: "US"`** gives the town in Texas. "San Juan, PR" is right.

## Countries

Size is after brotli. "Searches" are those of `extras/regions/test` and `bench/outside.ts`, and the packs and the router were tuned on many of them, so these two columns flatter. "Addresses" are Overture's, 300 a country, which nothing was tuned on directly. Empty means under 20 searches or no addresses.

| Country | KB | Searches | Given | Not given | Addresses, given | Not given |
|---|---|---|---|---|---|---|
| IR Iran | 999 | 31 | 87.1 | 87.1 |  |  |
| FR France | 998 | 5598 | 95.3 | 96.0 | 99.3 | 99.7 |
| PK Pakistan | 998 | 20 | 95.0 | 85.0 |  |  |
| IN India | 997 | 41 | 90.2 | 90.2 |  |  |
| MX Mexico | 997 | 1225 | 95.6 | 95.8 | 98.3 | 97.3 |
| RU Russia | 996 | 116 | 85.3 | 86.2 |  |  |
| CN China | 996 | 1408 | 96.0 | 96.1 |  |  |
| US United States | 996 | 2526 | 94.5 | 92.6 | 99.3 | 99.3 |
| ID Indonesia | 994 | 22 | 68.2 | 68.2 |  |  |
| DE Germany | 994 | 1538 | 98.1 | 97.5 | 99.0 | 98.3 |
| IT Italy | 685 | 1149 | 99.0 | 98.3 | 100.0 | 99.7 |
| PE Peru | 642 | 58 | 100.0 | 100.0 |  |  |
| TR Türkiye | 599 | 40 | 97.5 | 95.0 |  |  |
| UA Ukraine | 572 | 39 | 97.4 | 94.9 |  |  |
| BR Brazil | 539 | 1259 | 99.0 | 98.5 | 96.7 | 96.0 |
| PL Poland | 528 | 129 | 97.7 | 97.7 | 99.3 | 99.3 |
| ES Spain | 490 | 1239 | 99.4 | 96.9 | 99.3 | 97.3 |
| GB United Kingdom | 465 | 1227 | 99.9 | 96.7 |  |  |
| JP Japan | 427 | 1584 | 98.0 | 96.8 | 100.0 | 100.0 |
| PH Philippines | 405 | 23 | 100.0 | 91.3 |  |  |
| CA Canada | 361 | 1208 | 97.4 | 93.6 | 98.7 | 98.0 |
| FI Finland | 327 | 37 | 100.0 | 97.3 | 99.0 | 97.7 |
| PT Portugal | 297 | 31 | 96.8 | 90.3 | 100.0 | 100.0 |
| SE Sweden | 244 | 60 | 95.0 | 88.3 |  |  |
| RO Romania | 242 | 28 | 100.0 | 100.0 |  |  |
| AR Argentina | 232 | 83 | 96.4 | 89.2 |  |  |
| CZ Czechia | 224 | 34 | 100.0 | 100.0 | 100.0 | 99.7 |
| AU Australia | 223 | 1524 | 97.8 | 96.9 | 99.7 | 99.3 |
| CO Colombia | 218 | 60 | 90.0 | 85.0 | 99.7 | 99.7 |
| BG Bulgaria | 217 | 29 | 93.1 | 89.7 |  |  |
| CD Congo - Kinshasa | 214 | 21 | 95.2 | 85.7 |  |  |
| AT Austria | 201 | 33 | 100.0 | 100.0 | 100.0 | 98.7 |
| GR Greece | 196 | 69 | 97.1 | 98.6 |  |  |
| CH Switzerland | 177 | 43 | 97.7 | 93.0 | 99.7 | 92.0 |
| EE Estonia | 153 | 22 | 100.0 | 100.0 | 93.7 | 94.7 |
| HU Hungary | 150 | 33 | 100.0 | 100.0 |  |  |
| BE Belgium | 149 | 101 | 63.4 | 93.1 | 99.3 | 99.3 |
| SI Slovenia | 143 | 26 | 100.0 | 100.0 | 100.0 | 100.0 |
| VE Venezuela | 137 | 34 | 94.1 | 94.1 |  |  |
| NO Norway | 128 | 48 | 97.9 | 95.8 | 99.3 | 98.0 |
| ZA South Africa | 121 | 31 | 93.5 | 90.3 |  |  |
| HR Croatia | 114 | 32 | 100.0 | 96.9 | 99.7 | 96.7 |
| GT Guatemala | 107 | 23 | 95.7 | 91.3 |  |  |
| NL Netherlands | 105 | 49 | 95.9 | 98.0 | 100.0 | 99.7 |
| RS Serbia | 103 | 21 | 100.0 | 100.0 | 93.0 | 68.3 |
| CU Cuba | 100 | 21 | 95.2 | 85.7 |  |  |
| TW Taiwan | 99 | 31 | 100.0 | 93.5 | 100.0 | 97.3 |
| EC Ecuador | 95 | 33 | 100.0 | 93.9 |  |  |
| SK Slovakia | 94 | 35 | 94.3 | 97.1 | 99.7 | 94.3 |
| NZ New Zealand | 61 | 27 | 100.0 | 92.6 | 95.0 | 87.3 |
| CL Chile | 60 | 22 | 95.5 | 95.5 | 99.0 | 96.3 |
| DK Denmark | 59 | 32 | 96.9 | 96.9 | 100.0 | 96.3 |
| CR Costa Rica | 43 | 36 | 88.9 | 83.3 |  |  |
| HK Hong Kong SAR China | 30 | 17 |  |  | 100.0 | 100.0 |
| PR Puerto Rico | 28 | 129 | 98.4 | 96.9 |  |  |
| UY Uruguay | 25 | 14 |  |  | 98.0 | 91.3 |
| LU Luxembourg | 23 | 11 |  |  | 100.0 | 92.0 |
| IS Iceland | 15 | 11 |  |  | 99.7 | 99.3 |
| GL Greenland | 10 | 10 |  |  | 95.3 | 98.3 |
| FO Faroe Islands | 9 | 9 |  |  | 100.0 | 100.0 |
| PF French Polynesia | 9 | 2 |  |  | 100.0 | 99.7 |
| LI Liechtenstein | 8 | 0 |  |  | 100.0 | 99.7 |

Under 20 searches, so without a score (KB): TH 846, YE 757, AF 607, AE 513, KP 510, MA 435, IQ 411, NP 404, MM 402, LT 378, NG 377, VN 351, BD 341, KR 268, SY 253, MG 221, BY 218, LK 216, DZ 215, EG 207, KZ 196, AZ 191, BO 183, MY 171, KH 158, PY 139, MZ 131, BA 131, LV 125, DO 123, IE 121, ML 118, AO 118, GH 115, GE 109, UG 106, ET 106, CI 103, SN 100, CM 98, NE 98, LA 96, TD 93, OM 93, PA 93, UZ 89, SD 89, PG 87, SA 84, TZ 82, TN 81, HN 80, ZM 79, KE 78, BF 78, LB 74, AL 73, HT 71, MR 70, AM 69, SG 68, SL 67, LR 62, MD 61, RW 60, IL 60, MW 54, GN 53, KG 50, TJ 49, MN 48, BI 48, CF 45, SO 44, CG 43, MK 43, JO 43, SS 41, BJ 39, SV 38, XK 37, TG 36, ME 35, JM 32, PS 32, TM 32, LY 31, NA 30, GA 29, CY 29, GW 29, NI 28, TL 28, SB 26, ZW 23, CV 23, GM 21, BW 20, FJ 20, ER 20, GQ 17, VU 16, MT 14, GY 11, LS 11, SC 11, GP 11, QA 11, MQ 10, MU 10, PW 10, NC 10, BT 10, FM 9, KW 9, WS 9, RE 9, SZ 9, BS 9, SR 9, ST 8, AX 8, VI 8, LC 8, BN 8, BH 8, KM 8, GF 8, SM 7, BZ 7, TT 7, UM 7, MV 7, NR 6, DJ 6, BB 6, AD 6, MH 5, KI 5, GS 5, SJ 5, AQ 5, MP 5, GG 5, AG 4, YT 4, AS 4, VC 4, KN 4, TF 4, SH 4, DM 4, GD 4, TO 4, WF 4, GU 4, IO 4, MC 4, EH 4, TV 4, MO 4, HM 3, CK 3, IM 3, VA 3, VG 3, PM 3, JE 3, BQ 3, CX 3, AI 3, PN 3, KY 3, CC 3, NF 2, TK 2, FK 2, AW 2, BV 2, TC 2, CW 2, BM 2, GI 2, NU 2, SX 2, MF 2, MS 2, BL 1.
