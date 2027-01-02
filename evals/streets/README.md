# Geocoding benchmarks

Start with the [deployed benchmark](RESULTS.md#deployed-geocoding) for the Node 24 reader and [public map data](../../scripts/datasets.md). The npm packages and Workers use separate models. [Results](RESULTS.md) explains what the numbers measure. [The audit](GOAL.md) defines which claims the evidence can support.

The [matched comparison](RESULTS.md#all-four-engines-on-the-same-address-export) uses the same 1.17 GB index for local and server lookups. See [offline memory and house accuracy](RESULTS.md#house-numbers-and-streets-within-25-metres) and the [public v1 snapshots](../../scripts/datasets.md). The older [2.00 GB single-file experiment](RESULTS.md#one-file-for-offline-street-lookup) targets a 32,000-byte read limit. The separate 46.7 MB country files support place search.

A local `.gca` download answers both directions by itself. It assumes the caller knows the area. The worldwide index accepts unstructured text or coordinates with no area hint. It can also build a local download around a named place or inside an arbitrary rectangle, so a new place doesn't need a municipal polygon or an entry in the evaluation roster.

For a **32 KB limit per lookup**, the [block index](#cold-address-lookups) accepts a full address or a coordinate pair and returns a reusable neighborhood. The limit is 32,000 bytes of requested data including the directory. The viewer, HTTP headers and backing database have separate costs. A street search can run out of budget and return no answer.

## Try the built indexes

The [interactive benchmarks](https://cyrusnuevodia.github.io/geocodelm/benchmarks.html) work without installing the data. Follow [source preparation](sources/README.md) to rebuild the core indexes.

The original research drive also contains a local report (`reports/results.html`), an atlas (`reports/atlas.html`), a Vienna demo (`reader/Reader.html`) and supplementary code (`reports/research-source.zip`). These paths are relative to `datasets/streets/scratch/` and stay outside Git.

For worldwide search with the single-file prototype, keep the 1.995 GB `planet-file/earth.gcg` next to `planet-file/earth.mjs`. The local `planet-file/README.md` describes spelling correction, the checksum and the 32,000-byte read limit.

Run from the repository root with Node 24 on `PATH`. Use `mise exec -- node` if needed. These commands work offline once the files below exist.

```sh
e=evals/streets
d=datasets/streets/scratch
node "$d/planet-file/earth.mjs" '10 Downnig Street, London'
node "$d/planet-file/earth.mjs" --at=-0.1276938,51.5034937
node "$e/lookup.mjs" '10 Downing Street, London'
node "$e/lookup.mjs" --at=-0.12771,51.5035
node "$e/area.mjs" --box=-0.144,51.49,-0.109,51.522 --cc GB --name Westminster \
  --out "$d/westminster.gca"
node "$e/lookup.mjs" --file "$d/westminster.gca" 'Downing Street' 10
node "$e/lookup.mjs" --file "$d/westminster.gca" --at=-0.12771,51.5035 --sigma 10
node "$e/area.mjs" --place 'Oxford, GB' --km 2 --compact --out "$d/oxford.gca"
node "$e/area.mjs" --near=-0.12771,51.5035 --km 5 --cc GB --name Westminster \
  --fit 32000 --out "$d/neighborhood.gca"
```

`--km` gives the half-width in kilometres around the GeoNames point. The output prints the bounds and record count. An ambiguous name requires more context or `--box=west,south,east,north`. A rectangle must fit in a single longitude interval away from the poles. Worldwide reverse lookup handles the date line and poles directly.

For a hard download budget, use `--fit 32000` with `--near` or `--place`. The builder tests disks around the center up to `--km`, keeping the largest measured fit. It retains the selected layers inside the disk and counts the header, dictionaries and border in the budget. The printed `inside` count excludes the border. Forward searches cover only this neighborhood. Reverse returns `null` beyond `city.disk.reverseMetres`. The extra 103 m at default precision keeps nearby candidates in the file at that edge. A 32 KB neighborhood in a dense city can cover a small fraction of it.

If the [worldwide catalog](#neighborhood-downloads) is built, look up a name or GeoNames ID in `reports/downloads.csv` and pass its file to `lookup.mjs`. For example, the Melbourne download lives at `$d/downloads/AU/2158177.gca`. No file means no usable address inside the measured neighborhood.

To choose a file automatically, build the optional directory below. Each command prints a path relative to `$d/downloads` with the center, distance and usable radius, or `null` if no download covers the request.

```sh
node "$e/nearby.mjs" --at=144.96332,-37.814
node "$e/nearby.mjs" --place 'Melbourne, AU'
```

The directory selects the closest center whose disk covers the coordinates. A name first resolves to a town center and limits selection to that country. An ambiguous name can select the wrong town. An exact GPS point has a better chance of choosing the right neighborhood than a name alone. Selecting by point requires the directory. Selecting by name also needs the town index. Neither is required after you have a local file.

Local queries take a street, a house number and an optional postcode. `--compact` drops postcodes and collapses the distinction between mapped and doubly sourced points. The default 2 m coordinate tolerance preserves fine detail in dense blocks. `--radius 0` preserves the input coordinates rounded to six decimal places. These bounds refer to the local file's own input, which can already have up to 1 m of displacement from the worldwide build.

```js
import { readFileSync } from "node:fs"
import { openCity } from "./evals/streets/lookup.mjs"

const area = openCity(readFileSync("datasets/streets/scratch/westminster.gca"))
const hits = area.search("Downing Street", "10", "SW1A 2AA")
const nearby = area.reverse(-0.12771, 51.5035, 10)
```

Inspect `numberMatch` on candidates. A street estimate can be useful even when the exact house is absent. Reverse takes longitude, latitude and optional GPS standard deviation in metres per axis. It can return `null`. The street vote and the house choice can disagree. Treat `strong` as a heuristic, especially with noisy coordinates or an out-of-date map. A file doesn't know about houses just beyond its edges. Leave at least 100 m of margin for reverse searches.

Add `--registers "$d/national"` to a worldwide lookup to include the optional register layer. With `area.mjs`, this option loads one country directory and requires the selected country's data. The local file retains its own labels. It needs neither a shared dictionary nor a process serving the world index.

### Cold address lookups

Use a comma before the city or pass the three fields separately. The first command saves a file only on a match. Coordinates always take longitude first.

```sh
node "$e/by-name.mjs" '10 Downing Street, London' --out "$d/london.gcb"
node "$e/by-name.mjs" 'Downing Street' 10 London
node "$e/blocks.mjs" --at=-0.12771,51.5035
node "$e/blocks.mjs" --file "$d/london.gcb" 'Downing Street' 10
node "$e/blocks.mjs" --file "$d/london.gcb" --at=-0.12771,51.5035
```

The [street directory](by-name.mjs) chooses a block from the normalized city, street and number. It stores changes in block along a street. The reader checks the original labels before returning a match. A shared name or an ambiguous parse can send it to the wrong area. The budget covers every spelling and parse it tries. Use the full geocoder for autocomplete, unstructured places and fuzzy text.

The [spatial directory](blocks.mjs) subdivides a dense cell until its compressed contents fit. Each file includes the surrounding 100 m, so a lookup can cross a neighborhood edge without fetching another file. Reverse search accepts a point inside the file and returns up to five candidates within 100 m. Local street search returns only addresses inside the cell. The forward directory uses both source layers. Pass `--osm` to `blocks.mjs` to restrict reverse or local street searches to OSM.

For storage that supports ranges, `ranges(lon, lat)` and `routeAddress(query)` are generators. Each yields `{ file, offset, length }`. Send back exactly that slice as a Node Buffer with `.next(bytes)`. For HTTP, require a 206 response for the requested range. The helpers `readBlock(folder, lon, lat)` and `lookupAddress(folder, query)` do this on local files.

## Reproduce the experiment

Use a mise-enabled shell with Node 24 on `PATH`. Some Python checks call `mise exec -- node` directly. Install `uv`, `curl`, `shasum` and Go for the data pipeline and the benchmark client. Repository checks also need Bun and Just. The recorded Node version was 24.22.1.

First follow [source preparation](sources/README.md), including the separate December release and postal sidecars for the optional registers. The rebuild uses large planet dumps, hundreds of millions of projected rows and substantial temporary space. The world builder allows DuckDB up to 36 GB. Use the original snapshots for repeatable results. A current rolling download may have different contents. Keep the generated files under the ignored `datasets/` tree.

From the repository root, set these variables in the same shell for the following commands.

```sh
e=evals/streets
d=datasets/streets/scratch
p=datasets/streets/.venv/bin/python
mkdir -p "$d/reports" "$d/towns"
(cd datasets/streets && shasum -a 256 -c ../../evals/streets/sources/checksums.sha256)
node "$e/test.mjs"
node "$e/test-blocks.mjs"
"$p" -B -m unittest discover -s "$e" -p 'test_*.py'
node "$e/verify.mjs" panels sources
```

### Area trials

The roster assigns 125 development areas, 100 pilot areas and 900 expansion areas before scoring. The other 2,522 eligible areas and 3,922 sparse areas have their own frozen list. Development data never enters the reported accuracy totals. Each command below takes a worker count. Reduce it on smaller machines. Save the pilot result before expanding. Only proceed if both the pooled and equal-area forward rates for the joint 2 m files reach 95%.

```sh
node "$e/matrix.mjs" pilot 4
node "$e/verify.mjs" pilot
node "$e/matrix.mjs" expansion 4
node "$e/verify.mjs" full
node "$e/matrix.mjs" additional 4
node "$e/verify.mjs" additional
node "$e/matrix.mjs" sparse 4
node "$e/verify.mjs" sparse
node --max-old-space-size=12000 "$e/limits.mjs"
node "$e/latency.mjs"
```

[The matrix](matrix.mjs) fixes the layers, quality and tolerances. Each worker encodes, decodes, compares all retained fields and measures the maximum position error before running queries. Run files include fingerprints for the input rows, code, settings and saved bytes. A repeat skips complete matching runs and rejects stale ones. To start a new trial, use a fresh `STREETS` directory with the same `panel.json`, `records`, `extra/panel.json` and `extra/records`. Keep old results separate.

The four `reports/{pilot,full,additional,sparse}.csv` files list individual outcomes, including failures and untestable areas. The first columns describe the joint 2 m file. The remaining columns give bytes and hit counts for each variant. Divide by `n` only when it is positive. `full` includes `pilot`. Use the JSON files for per-source splits, distributions and the number passing both directions under 32,000 bytes. [The diagnostic](limits.mjs) separately measures missing address labels and unavoidable conflicts at identical coordinates. It never feeds examples back into the serving code.

### Worldwide build

[The planet builder](world_build.py) uses the complete Layercake file and versioned [OSM daily changes](https://planet.openstreetmap.org/replication/day/000/005/). It updates only nodes through the start of December 21 UTC. Ways and relations retain their original geometry. The optional [national builder](national.py) reads all 41 register countries. Neither build receives the city roster or evaluation prompts.

```sh
"$p" -B "$e/changes.py"
(
  cd datasets/streets
  .venv/bin/python -B ../../evals/streets/world_build.py --changes --quantum 125 --out scratch/earth
  .venv/bin/python -B ../../evals/streets/world_build.py --changes --quantum 1 --out scratch/e7
  .venv/bin/python -B ../../evals/streets/national.py
)
"$p" -B "$e/check-world.py" earth e7
"$p" -B "$e/check-registers.py"
"$p" -B "$e/coverage.py" --out reach
node "$e/towns.mjs" build "$d/towns" > "$d/towns/build.json"
node "$e/test-towns.mjs" "$d/towns" eval
node "$e/compress.mjs" "$d/earth" "$d/atlas"
node "$e/compress.mjs" "$d/registers" "$d/national"
node "$e/compress.mjs" "$d/earth" "$d/atlas" --verify
node "$e/compress.mjs" "$d/registers" "$d/national" --verify
```

The E7 build retains coordinates in ten-millionths of a degree for comparison. `earth` and `registers` are intermediate indexes. `atlas` and `national` share their raw label dictionaries but replace the point and posting pages with packed columns. The conversion verifies every recovered column. The second pass rereads the saved files. Serving needs only `atlas`, `towns/towns.zst` and any selected register layer.

### Build the block index

The builder reads the same two worldwide layers. The first step can be split by passing a zero-based worker number and a worker count after `"$d/blocks" all`. Finish every strip before building the street directory. The temporary `name-parts` directory takes about 8.4 GB and is needed through the route audit. Only the 720 numbered `.gcb` strips and the four `.idx` and `.bin` files in `blocks` are needed for runtime queries.

```sh
node --max-old-space-size=14000 "$e/block-build.mjs"
node --max-old-space-size=7800 "$e/index-names.mjs"
"$p" -B "$e/index_names.py"
"$p" -B "$e/check_routes.py"
```

The [route audit](check_routes.py) expands every run and checks that the selected block supplied that hashed key. It computes a conservative byte bound for one fully specified key. It doesn't measure how well free text parses or disambiguate repeated names.

### Neighborhood downloads

The [batch builder](catalog.mjs) assigns GeoNames centers in a stable order by the hash of the source ID. It retains the home country's register when available, uses mapped addresses in every country, and caps each file at 32,000 bytes. Each disk extends at most 5,103 m from its center. The first 5,000 m are eligible for reverse lookup. In dense areas, the disk shrinks to fit. The same address can occur in more than one download.

```sh
node "$e/catalog.mjs" 100 1
node "$e/catalog.mjs" 1000 4
node "$e/catalog.mjs" 237941 8
node "$e/verify.mjs" downloads
"$p" -B "$e/nearby.py" build
```

The builder checks each decoded location and tests forward and reverse retrieval on a stored example in each file. Where a border contains a point, it also tests rejection there. These checks test the implementation. Only the separately scored panels measure accuracy. The CSV counts decoded points inside the usable radius, so a point rounding across the edge can shift the count from the builder's pre-encoding value. Files, source identity and resumable batches live in `$d/downloads`.

The border includes source points close enough to matter at these latitudes. Clipping can still change the result. Two nearby records with the same label can merge differently near an edge, and quantization can shift a tie. The builder rejects local rectangles that cross the date line. The closest center in this snapshot is over 32 km from that line.

### Blind replays

[The public scorer](rivals.py) downloads the pinned [Capillary benchmark](https://github.com/IchoTolotos/capillary/tree/465404fc5d2526605c274a747388d5d0e9b80d72/bench), checks its hashes and recreates each competitor's scores from individual responses. Only the blinded request files reach [the runner](replay.mjs). Development probes compare both encodings before the public replay. Keep the post-cutoff data under `src/future` exclusively for evaluation.

```sh
"$p" -B "$e/rivals.py" prepare
"$p" -B "$e/rivals.py" dev
for index in earth atlas
do
  node "$e/replay.mjs" --world "$d/$index" --out "$d/rivals/$index"
done
node "$e/test-world.mjs"
node "$e/verify.mjs" world
node "$e/replay.mjs" --input "$d/rivals/blind" --out "$d/rivals/geocodelm"
node "$e/verify.mjs" rivals

# Hold query code and requests fixed, then remove the December node updates.
(cd datasets/streets && .venv/bin/python -B ../../evals/streets/world_build.py --out scratch/before-updates)
node "$e/compress.mjs" "$d/before-updates" "$d/baseline-atlas"
node "$e/compress.mjs" "$d/before-updates" "$d/baseline-atlas" --verify
node "$e/replay.mjs" --world "$d/baseline-atlas" --input "$d/rivals/blind" --out "$d/rivals/earlier"
node "$e/verify.mjs" earlier

# Isolate two weeks of changes. The second release matches the date in Capillary's report.
for release in 261206 261220
do
  name=photon-$release
  (
    cd datasets/streets
    .venv/bin/python -B ../../evals/streets/sources/photon.py --release "$release" download project
    .venv/bin/python -B ../../evals/streets/world_build.py --photon "$release" --out "scratch/$name-world" --threads 4
  )
  node "$e/compress.mjs" "$d/$name-world" "$d/$name-atlas"
  node "$e/compress.mjs" "$d/$name-world" "$d/$name-atlas" --verify
  node "$e/replay.mjs" --world "$d/$name-atlas" --input "$d/rivals/blind" --out "$d/rivals/$name"
  node "$e/verify.mjs" "$name"
done

# Test a separate projection and search strategy on the same December 20 dump.
name=photon-261220-e7
(
  cd datasets/streets
  .venv/bin/python -B ../../evals/streets/sources/photon.py --release 261220 --e7 project
  .venv/bin/python -B ../../evals/streets/world_build.py --photon 261220 --photon-e7 \
    --out "scratch/$name-world" --threads 4
)
node "$e/compress.mjs" "$d/$name-world" "$d/$name-atlas"
node "$e/compress.mjs" "$d/$name-world" "$d/$name-atlas" --verify
node "$e/test-world.mjs" --photon
node "$e/replay.mjs" --world "$d/$name-atlas" --input "$d/rivals/blind" --out "$d/rivals/$name"
node "$e/number-lists.mjs"
node "$e/verify.mjs" "$name" number-lists

"$p" -B "$e/future.py"
"$p" -B "$e/fresh.py" prepare
node --max-old-space-size=12288 "$e/replay.mjs" --input "$d/fresh" --out "$d/fresh/osm"
node --max-old-space-size=12288 "$e/replay.mjs" --input "$d/fresh" --out "$d/fresh/augmented" \
  --registers "$d/national"
node "$e/verify.mjs" future
"$p" -B "$e/availability.py"
"$p" -B "$e/cityless.py" run
"$p" -B "$e/nearby.py" run

# Four hours of new nodes after the engine and scoring rules were fixed.
"$p" -B "$e/prospective.py" prepare
node "$e/replay.mjs" --input "$d/prospective" --out "$d/prospective/osm"
node "$e/replay.mjs" --input "$d/prospective" --out "$d/prospective/augmented" --registers "$d/national"
node "$e/verify.mjs" prospective
node --max-old-space-size=8000 "$e/block-audit.mjs"
node "$e/verify.mjs" protocol blocks cityless

# Each HTTP trial needs Go on PATH.
node "$e/http.mjs" quality
node "$e/http.mjs" houses
node "$e/http.mjs" peak16
node "$e/http.mjs" sustained 200
node "$e/verify.mjs"
just build && just check
```

The last Node command reruns score calculations, checks request and response digests, serving identity, coverage, files and timing records, then writes `reports/summary.json`. A failed evidence check produces a nonzero exit. A verified experiment can still miss a quality target. Read the individual verdicts before making a claim.

The [prospective protocol](protocol.json) records the local time of the freeze, the two data identities and source hashes. The [block audit](block-audit.mjs) checks every directory cell and payload, then compares ordered reverse responses to each frozen replay. It runs the street search from the masked text alone. To split the work, use `initial` after the public and ten-day replays, followed by `extend` once the four-hour replay is ready. The [city-tag check](cityless.json) separately tests the omitted new nodes that had a number and street but lacked a city.

The single-download diagnostic supplies street, house number and city separately for forward requests. The directory sees the city name alone. Reverse sees only the query coordinates. Missing routes and empty answers count as misses. No fallback is allowed. The separate score on covered requests compares against the augmented index on the same rows, with its normal free-text input.

### HTTP throughput

After `verify.mjs rivals` passes, use Go and Node 24 to exercise the same geocoder through a loopback HTTP server with four workers. The [harness](http.mjs) compiles the pinned, unmodified Go client, starts a fresh server per command, writes the raw responses and timings in `$d/rivals/http` and closes the server. There is no answer cache. Filesystem caches can be warm. The client and server share the host without CPU pinning.

The quality and houses commands compare ordered coordinates and house numbers with the frozen direct replay by source ID. Peak uses 16 concurrent clients for 30 seconds. Sustained schedules 200 requests per second for 180 seconds. The two throughput tests start with 500 warmup queries each and draw from the full 66,000-query pool, which includes development rows. Reported latency starts at the scheduled time, including client delay. The Go client uses send time for its own closed-loop log. These timings describe this machine only.

## Sources and redistribution

The data stays outside Git. The project code license doesn't relicense generated indexes. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL, via [Layercake](https://layercake.openstreetmap.us/layers/addresses/), [Photon](https://download1.graphhopper.com/public/), [OpenStreetData](https://openstreetdata.org/) and OSM replication. Towns and regions © [GeoNames](https://www.geonames.org/export/), CC BY. [Overture Maps Foundation](https://docs.overturemaps.org/guides/addresses/) combines data from multiple providers. Check its [per-source attribution and licensing terms](https://docs.overturemaps.org/attribution/) for the releases and countries being used, including divisions. The benchmark doesn't establish redistribution rights for a merged database.
