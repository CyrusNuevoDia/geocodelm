# Private datasets

From the repository root, use a Wrangler login with read access to the private `geocodelm-data` bucket. Download only the dataset you need. The [restore script](restore-dataset.sh) checks the complete archive against a pinned SHA-256 before extracting it. Once you restore the full dataset, offline lookups need no credentials.

## Country files for forward search

```sh
bash scripts/restore-dataset.sh countries
export GEOCODELM_DATA="$PWD/datasets/countries/a06927d43ea03220aec476c7"
bun run geocodelm geocode 75008 --country=FR --json
```

Set the variable before starting the CLI or importing the built forward package. The archive contains 250 Brotli country files and three separate landmark files under `br/` (46,680,466 bytes). A local `just build` supplies the same files in `dist/files`. The SDK’s `baseUrl` and Worker R2 binding expect a [complete asset export](../README.md#hosting-assets), so keep those separate from these archives.

## Read houses on demand

You can skip the 1.17 GB download. Restore the experimental Node 24 reader once, then use Wrangler’s authenticated R2 binding. This setup doesn’t deploy a Worker or make the data public.

```sh
bash scripts/restore-dataset.sh reader
reader=datasets/reader/0784d0dd49f7281718285748
npm install --prefix "$reader" --no-save --no-package-lock wrangler@4.177.0
node "$reader/lookup.mjs" 51.5034937 -0.1276938
node "$reader/lookup.mjs" "10 Downing Street, London"
```

Each CLI command opens a new reader. In a long-running Node process, call `await openRemote(bucket, { reverseOnly: true })` from `reader.mjs` for GPS, or `await openRemote(bucket)` for both directions. Reuse that instance across calls to `await db.reverseGeocode(lat, lng)` and `await db.geocode(address)`. Both return arrays. Use `db.stats()` for cumulative bytes and reads, then `db.close()` when finished.

The reader uses [R2 byte ranges](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#ranged-reads) to request compressed pages by offset, splitting reads at archive part boundaries. It caches decoded pages in memory. The [replay](../evals/streets/RESULTS.md#reading-house-data-on-demand) measures bytes and request counts. A lookup can fail if it needs more than 256 distinct pages. Keep this experiment separate from the city SDK and its Worker memory limits.

## House index for offline experiments

```sh
# Use the reader from the previous section. Offline mode doesn’t require the Wrangler library.
bash scripts/restore-dataset.sh houses
node "$reader/lookup.mjs" --offline "10 Downing Street, London"
```

The [matched experiment](../evals/streets/RESULTS.md#house-numbers-and-streets-within-25-metres) uses the 17 files under `datasets/houses/e254660b92c41702542a5af4/photon-261220-e7-atlas/` and the adjacent `towns/towns.zst`. Allow 2.5 GB of free space during extraction. The 1,170,439,598 bytes of index data need the experimental Node reader. The npm SDK can’t open them.

## Refreshing a snapshot

Each prefix is `<dataset>/<first 24 hex digits of the archive SHA-256>/`. Keep the source attribution in `NOTICE`. Store `countries.tar` and the matching experimental `reader.tar` in one piece each and split `houses.tar` into 128 MiB parts numbered from `00`. Verify the remote bytes before writing `manifest.json` with the archive hash and each file and part’s byte count and SHA-256. Pin the verified digest and part range in the restore script. The reader embeds the house snapshot’s file offsets and prefix. Update both together. The CDN sync workflow doesn’t manage these snapshots.
