# Rebuild the street sources

Run from the repository root with `uv` and `curl`. The scripts resolve data paths from `datasets/streets`. They use Python 3.12.3 and the direct dependencies pinned in [requirements.txt](requirements.txt).

```sh
mkdir -p datasets/streets
cd datasets/streets
S=../../evals/streets/sources
test -x .venv/bin/python || uv venv --python 3.12.3 .venv
uv pip install --python .venv/bin/python -r "$S/requirements.txt"
P=.venv/bin/python

"$P" -B "$S/fetch.py" layercake geonames old
"$P" -B "$S/overture.py" divisions 2026-11-18.0
"$P" -B "$S/cities.py"
"$P" -B "$S/clip.py" osm old 2026-11-18.0
"$P" -B "$S/panel.py"
"$P" -B "$S/photon.py" download project
"$P" -B "$S/clip.py" photon
"$P" -B "$S/export.py" reg old osm photon audit
"$P" -B "$S/export.py" --extra reg photon audit
```

For the separate country indexes, while still inside `datasets/streets`, run `"$P" -B "$S/overture.py" 2026-12-16.0` and then `(cd ../.. && datasets/streets/.venv/bin/python -B evals/streets/postal.py)`. The locality sidecars follow the raw December register in row order. December doesn't enter the panel.

## Frozen inputs

- [Layercake addresses](https://data.openstreetmap.us/layercake/addresses.parquet) and the [GeoNames dumps](https://download.geonames.org/export/dump/) roll forward. If either digest changes, restore the original `src/layercake.parquet` or the files under `../geonames/` (cities500, countryInfo, admin1CodesASCII). [checksums.sha256](checksums.sha256) identifies the required files. A checksum alone can't recover an expired snapshot.
- [OpenStreetData](https://files.openstreetdata.org/addresses/) supplied 35 May 2023 `{CC}-houses.tsv.gz` archives. GL, HK, NC, NZ, PF and SG returned 404. All 41 [countries](countries.txt) still participate in city matching.
- [Overture](https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/) serves `s3://overturemaps-us-west-2/release/{release}/theme=addresses/type=address/` and November's `theme=divisions/type=division_area/`. The scripts check the sorted object listings, all eight division files and the projected register row counts.
- [Photon 261206](https://download1.graphhopper.com/public/photon-dump-planet-release-261206.jsonl.zst) resumes in 128 MiB ranges and checks MD5 `eae6c0b3ae8f547b149338b57ff11257`. Allow space for two copies of the 27.23 GB compressed file during assembly, plus Parquet outputs. To overlap the work, run `download` and `project` in separate terminals.
- The separate [Photon 261220](https://download1.graphhopper.com/public/photon-dump-planet-release-261220.jsonl.zst) replay uses `--release 261220` for both steps, a [published MD5](https://download1.graphhopper.com/public/photon-dump-planet-release-261220.jsonl.zst.md5) of `7cf93c761cbaa919117467df82b2c7f4`, and an isolated `src/photon-261220` directory. That export doesn't enter the area panels.

Re-run interrupted steps in the same snapshot directory. Downloaded inputs are verified before publication and completed Parquet shards are reused. Set `JOBS` to limit workers for the register, clip and Photon projection. Each clip uses all 7,569 polygons in `scratch/final-areas.json`, with overlaps resolved in population order. Selection uses only Layercake and November register coverage. The expected 1,125-city `scratch/panel.json` has SHA-256 `f605964ad482f77a56a5fc9560d1ca52d1ca5c66f5abddcb520cea31cb3677f7`.
