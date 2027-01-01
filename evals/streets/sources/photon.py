"""Resume the dated Photon dump and project its addresses without expanding the whole planet to disk."""

import argparse
import hashlib
import io
import os
import time
from collections import Counter, deque
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from pathlib import Path

import msgspec
import pyarrow as pa
import pyarrow.parquet as pq
import requests
import zstandard as zstd
from snapshot import publish, require_files

RELEASES = {
    "261206": (27_229_975_061, "eae6c0b3ae8f547b149338b57ff11257", "src/photon"),
    "261220": (27_314_799_282, "7cf93c761cbaa919117467df82b2c7f4", "src/photon-261220"),
}
PART = 128 * 1024 * 1024


def get_part(i):
    start = i * PART
    stop = min(SIZE, start + PART)
    path = ROOT / f"p{i:04}"
    for attempt in range(6):
        pos = start + (path.stat().st_size if path.exists() else 0)
        if pos == stop:
            return
        if pos > stop:
            raise ValueError(f"Oversized range file: {path}")
        headers = {"Range": f"bytes={pos}-{stop - 1}", "Accept-Encoding": "identity"}
        try:
            with requests.get(
                URL, headers=headers, stream=True, timeout=(10, 90)
            ) as response:
                response.raise_for_status()
                expected = f"bytes {pos}-{stop - 1}/{SIZE}"
                if (
                    response.status_code != 206
                    or response.headers.get("Content-Range") != expected
                ):
                    raise ValueError(f"Expected HTTP 206 and Content-Range {expected}")
                with path.open("ab") as out:
                    for chunk in response.iter_content(256 * 1024):
                        out.write(chunk)
            if path.stat().st_size == stop - start:
                return
        except requests.RequestException:
            if attempt == 5:
                raise
        time.sleep(3 * (attempt + 1))
    raise ValueError(f"Incomplete range file: {path}")


def input_stream():
    """Projection may run concurrently with download. Consume only complete ranges."""
    digest = hashlib.md5()
    for i in PARTS:
        required = min(PART, SIZE - i * PART)
        path = ROOT / f"p{i:04}"
        for _ in range(7200):
            if PLANET.exists():
                with PLANET.open("rb") as src:
                    src.seek(i * PART)
                    chunk = src.read(required)
                break
            try:
                if path.stat().st_size == required:
                    chunk = path.read_bytes()
                    break
            except FileNotFoundError:
                pass
            time.sleep(1)
        else:
            raise TimeoutError(path)
        if len(chunk) != required:
            raise ValueError(f"Short read at range {i}")
        digest.update(chunk)
        yield chunk
    if digest.hexdigest() != MD5:
        raise ValueError(f"Photon MD5 mismatch: {digest.hexdigest()}")


def download():
    if PLANET.exists():
        with PLANET.open("rb") as f:
            if (
                PLANET.stat().st_size != SIZE
                or hashlib.file_digest(f, "md5").hexdigest() != MD5
            ):
                raise ValueError(f"Unexpected Photon snapshot: {PLANET}")
        return
    with ThreadPoolExecutor(5) as pool:
        tasks = [pool.submit(get_part, i) for i in PARTS]
        for count, task in enumerate(as_completed(tasks), 1):
            task.result()
            print("downloaded", count, len(tasks), flush=True)
    tmp = ROOT / "planet.zst.tmp"
    with tmp.open("wb") as out:
        for chunk in input_stream():
            out.write(chunk)
    publish(tmp, PLANET)
    for i in PARTS:
        (ROOT / f"p{i:04}").unlink()
    print("Verified", MD5, flush=True)


class Address(msgspec.Struct):
    street: str | None = None
    city: str | None = None
    suburb: str | None = None
    district: str | None = None
    locality: str | None = None
    county: str | None = None
    state: str | None = None


class Place(msgspec.Struct):
    housenumber: str | None = None
    postcode: str | None = None
    centroid: tuple[float, float] | None = None
    country_code: str | None = None
    address: Address | None = None
    object_type: str | None = None
    object_id: int | None = None
    address_type: str | None = None


class Record(msgspec.Struct):
    type: str
    content: list[Place]


schema = pa.schema(
    [
        ("street", pa.string()),
        ("number", pa.string()),
        ("postcode", pa.string()),
        ("x", pa.int32()),
        ("y", pa.int32()),
        ("country", pa.string()),
        ("city", pa.string()),
        ("district", pa.string()),
        ("suburb", pa.string()),
        ("locality", pa.string()),
        ("county", pa.string()),
        ("state", pa.string()),
        ("type", pa.string()),
        ("osm_id", pa.int64()),
        ("kind", pa.string()),
    ]
)
decode = msgspec.json.Decoder(Record).decode


def extract(data, scale):
    counts = Counter()
    records = []
    for line in data.split(b"\n"):
        if b'"housenumber"' not in line:
            continue
        obj = decode(line)
        counts[obj.type] += 1
        for p in obj.content:
            if not p.housenumber:
                continue
            if p.centroid is None:
                counts["missing centre"] += 1
                continue
            x, y = p.centroid
            a = p.address or Address()
            if not a.street:
                counts["missing street"] += 1
            records.append(
                (
                    a.street,
                    p.housenumber,
                    p.postcode,
                    round(x * scale),
                    round(y * scale),
                    p.country_code,
                    a.city,
                    a.district,
                    a.suburb,
                    a.locality,
                    a.county,
                    a.state,
                    p.object_type,
                    p.object_id,
                    p.address_type,
                )
            )
    counts["rows"] = len(records)
    batch = pa.record_batch(list(zip(*records)), schema=schema) if records else None
    return counts, batch


def chunks(stream):
    while data := stream.read(32 * 1024 * 1024):
        data += stream.readline()
        if not data.endswith(b"\n"):
            raise ValueError("Incomplete JSONL chunk")
        yield data


def batches(stream, scale):
    # Bound the queue to nine 32 MiB reads while retaining input order across workers.
    with ProcessPoolExecutor(int(os.environ.get("JOBS", "5"))) as pool:
        pending = deque()
        for data in chunks(stream):
            pending.append(pool.submit(extract, data, scale))
            if len(pending) == 9:
                yield pending.popleft().result()
        while pending:
            yield pending.popleft().result()


def project(stream, folder, scale):
    counts = Counter()
    index = 0
    written = 0
    writer = None
    for c, batch in batches(stream, scale):
        counts.update(c)
        if batch is None:
            continue
        if writer is None:
            tmp = folder / f"{index:04}.tmp"
            writer = pq.ParquetWriter(tmp, schema, compression="zstd")
        writer.write_batch(batch)
        written += len(batch)
        if written >= 750_000:
            writer.close()
            tmp.replace(tmp.with_suffix(".parquet"))
            index += 1
            written = 0
            writer = None
            print(index, counts, flush=True)
    if writer:
        writer.close()
        tmp.replace(tmp.with_suffix(".parquet"))
        index += 1
    return counts, index


def build(root, scale):
    root.mkdir(exist_ok=True)
    projected = root / "projected.json"
    if projected.exists():
        rows = msgspec.json.decode(projected.read_bytes())["rows"]
        if sum(pq.read_metadata(p).num_rows for p in root.glob("*.parquet")) != rows:
            raise ValueError("Incomplete Photon projection")
        return
    folder = root / "projection"
    folder.mkdir(exist_ok=True)
    files = input_stream()

    class Chunks:
        def read(self, _):
            return next(files, b"")

    with zstd.ZstdDecompressor().stream_reader(
        Chunks(), read_across_frames=True
    ) as reader:
        counts, index = project(io.BufferedReader(reader), folder, scale)
    # Exhaust the iterator to enforce MD5 even if the decoder stopped at a frame boundary.
    if next(files, None) is not None:
        raise ValueError("Unconsumed Photon ranges")
    names = {f"{i:04}.parquet" for i in range(index)}
    require_files(folder, names)
    for name in sorted(names):
        tmp = folder / name
        dest = root / name
        if dest.exists():
            # A restart may find shards published before the final manifest.
            with dest.open("rb") as old, tmp.open("rb") as new:
                if (
                    hashlib.file_digest(old, "sha256").digest()
                    != hashlib.file_digest(new, "sha256").digest()
                ):
                    raise ValueError(f"Refusing to replace {dest}")
            tmp.unlink()
        else:
            publish(tmp, dest)
    require_files(root, names)
    tmp = projected.with_suffix(".tmp")
    tmp.write_bytes(msgspec.json.encode(dict(counts)))
    publish(tmp, projected)
    print(counts, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", choices=RELEASES, default="261206")
    parser.add_argument(
        "--e7",
        action="store_true",
        help="Keep seven decimal places in a separate projection",
    )
    parser.add_argument("steps", nargs="+", choices=["download", "project"])
    args = parser.parse_args()
    SIZE, MD5, folder = RELEASES[args.release]
    URL = f"https://download1.graphhopper.com/public/photon-dump-planet-release-{args.release}.jsonl.zst"
    PARTS = range((SIZE + PART - 1) // PART)
    ROOT = Path(folder)
    PLANET = ROOT / "planet.zst"
    ROOT.mkdir(exist_ok=True, parents=True)
    for step in args.steps:
        if step == "download":
            download()
        elif args.e7:
            build(ROOT / "e7", 10_000_000)
        else:
            build(ROOT, 1_000_000)
