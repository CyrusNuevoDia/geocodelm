"""Draws a random sample of real addresses in every country from Overture's address files, for testing only.

    cloud/run cpu=32 memory=110 minutes=20 note=judge -- 'python3 packs/judge/fetch.py'

Reads all of release 2026-12-16.0 (64 files, 27.7 GB) from Overture's public bucket and keeps up to KEEP addresses a country, each as
likely as any other, so towns weigh by how many addresses they have. Writes data/addresses/{sample.jsonl,counts.json}. Nothing from
these files goes into a package: the owner approved the download for testing.
"""
import json, os, sys, time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from pyarrow import fs

ROOT = "overturemaps-us-west-2/release/2026-12-16.0/theme=addresses/type=address/"
COLUMNS = ["country", "postcode", "street", "number", "postal_city", "address_levels", "bbox", "sources"]
KEEP = 12000

def bucket():
    return fs.S3FileSystem(anonymous=True, region="us-west-2")

def scan(job):
    at, path = job
    draw, counts, kept = np.random.default_rng([20261224, at]), Counter(), {}
    pa.set_cpu_count(1)
    with bucket().open_input_file(path) as f:
        for batch in pq.ParquetFile(f, pre_buffer=True).iter_batches(200_000, columns=COLUMNS):
            table = pa.Table.from_batches([batch]).append_column("draw", pa.array(draw.random(len(batch))))
            for item in pc.value_counts(table["country"]).to_pylist():
                country, n = item["values"], item["counts"]
                counts[country] += n
                mine = table.filter(pc.equal(table["country"], country)) if n < len(table) else table
                old = kept.get(country)
                both = pa.concat_tables([old, mine]) if old is not None else mine
                kept[country] = both.take(pc.select_k_unstable(both, KEEP, [("draw", "ascending")])) if len(both) > KEEP else both.combine_chunks()
    return counts, {c: t.to_pylist() for c, t in kept.items()}

if __name__ == "__main__":
    started = time.time()
    files = sorted(i.path for i in bucket().get_file_info(fs.FileSelector(ROOT)) if i.path.endswith(".parquet"))
    counts, kept, failed = Counter(), {}, []
    with ProcessPoolExecutor(min(len(files), 40)) as pool:
        jobs = {pool.submit(scan, (i, f)): f for i, f in enumerate(files)}
        for done, job in enumerate(as_completed(jobs), 1):
            try: n, rows = job.result()
            except Exception as error: failed.append((jobs[job], repr(error)[:300])); continue
            counts.update(n)
            for c, r in rows.items(): kept[c] = sorted(kept.get(c, []) + r, key=lambda x: x["draw"])[:KEEP]
            if done % 8 == 0: print(done, "files", round(time.time() - started), "s", flush=True)
    for f in failed: print("FAILED", *f)
    os.makedirs("data/addresses", exist_ok=True)
    with open("data/addresses/sample.jsonl.new", "w") as out:
        for c in sorted(kept):
            for r in kept[c]:
                box = r["bbox"]
                out.write(json.dumps({"country": c, "lat": round((box["ymin"] + box["ymax"]) / 2, 5), "lng": round((box["xmin"] + box["xmax"]) / 2, 5), "number": r["number"], "street": r["street"],
                    "postcode": r["postcode"], "city": r["postal_city"], "levels": [l["value"] for l in r["address_levels"] or []], "source": (r["sources"] or [{}])[0].get("dataset")}, ensure_ascii=False) + "\n")
    os.replace("data/addresses/sample.jsonl.new", "data/addresses/sample.jsonl")
    json.dump(dict(counts.most_common()), open("data/addresses/counts.json", "w"))
    print(f"{len(files) - len(failed)} of {len(files)} files, {sum(counts.values()):,} addresses, {len(counts)} countries, {time.time() - started:.0f} s")
    for c, n in counts.most_common():
        r = kept[c]
        share = lambda k: round(100 * sum(bool(x[k]) for x in r) / len(r))
        named = round(100 * sum(any(l["value"] for l in x["address_levels"] or []) or bool(x["postal_city"]) for x in r) / len(r))
        x = r[0]
        print(f"{c} {n:>11,}  town or area {named}%  postcode {share('postcode')}%  street {share('street')}%  e.g. {[x['number'], x['street'], x['postcode'], x['postal_city'], [l['value'] for l in x['address_levels'] or []]]}")
    sys.exit(bool(failed))
