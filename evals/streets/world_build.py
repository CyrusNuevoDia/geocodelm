"""Offline OSM address store. All paths are relative to datasets/streets.

The primary order is geographic. The secondary order stores only ordinal
references, so even arbitrary house + street prefixes have a contiguous range.
Neither stage receives a city list or search examples.
"""

import argparse
import re
import struct
import time
import unicodedata
from collections import Counter
from pathlib import Path

import duckdb
import numpy as np
import orjson
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import zstandard as zstd

SOURCE = Path("src/layercake.parquet")
CHANGES = Path("src/changes/nodes.parquet")
PAGE = 1024
WIDTH = 72001
STEP = 50000
FIELDS = ("street", "number", "city", "postcode")
START = time.monotonic()


def log(*args):
    print(round(time.monotonic() - START, 1), *args, flush=True)


def digest(path):
    with path.open("rb") as f:
        from hashlib import file_digest

        return file_digest(f, "sha256").hexdigest()


def project(raw, groups):
    """Read sequential point WKB. Retain seven decimal places for reverse ties."""
    paths = [
        "addr:" + name
        for name in ["street", "housenumber", "city", "postcode", "place"]
    ]
    file = pq.ParquetFile(SOURCE)
    counts = Counter()
    for i in range(0, groups, 16):
        dest = raw / f"{i:04}.parquet"
        if dest.exists():
            continue
        writer = None
        for batch in file.iter_batches(
            row_groups=range(i, min(groups, i + 16)),
            columns=["geometry", "id", "type", *paths],
            batch_size=200_000,
        ):
            geom = batch.column("geometry")
            counts["input"] += len(batch)
            counts["noGeometry"] += geom.null_count
            if geom.null_count:
                batch = batch.filter(pc.is_valid(geom))
                geom = batch.column("geometry")
            assert pc.all(pc.equal(pc.binary_length(geom), 21)).as_py()
            records = np.frombuffer(
                geom.buffers()[2], np.dtype([("prefix", "S5"), ("xy", "<f8", (2,))])
            )
            assert len(records) == len(batch) and np.all(
                records["prefix"] == b"\x01\x01"
            )
            xy = np.rint(records["xy"] * 1e7).astype(np.int32)
            row = pa.record_batch(
                [
                    batch.column("id"),
                    pc.equal(batch.column("type"), "node"),
                    xy[:, 0],
                    xy[:, 1],
                    *[batch.column(p) for p in paths],
                ],
                names=["id", "is_node", "x", "y", *FIELDS, "place"],
            )
            if writer is None:
                writer = pq.ParquetWriter(
                    dest.with_suffix(".tmp"), row.schema, compression="zstd"
                )
            writer.write_batch(row)
        writer.close()
        dest.with_suffix(".tmp").replace(dest)
        if i % 160 == 0:
            log("projected", i, counts)
    meta = [file.metadata.row_group(i) for i in range(groups)]
    geom_index = file.schema.names.index("geometry")
    return {
        "input": sum(b.num_rows for b in meta),
        "noGeometry": sum(b.column(geom_index).statistics.null_count for b in meta),
    }


# Same script-preserving fold as names.mjs. Keep labels verbatim for output.
extra = str.maketrans(
    {"ß": "ss", "œ": "oe", "ø": "o", "ł": "l", "đ": "d", "æ": "ae", "ð": "d"}
)
punct = re.compile(r"[\W_]+")


def key(value, field):
    if field not in ("street", "number"):
        return value
    s = unicodedata.normalize("NFKD", value).lower().translate(extra)
    folded = punct.sub("", s)
    if field == "number" and folded.isascii() and folded.isdigit() and len(folded) < 10:
        return folded.zfill(10)
    return folded


class Pages:
    def __init__(self, folder, name, level):
        self.data = (folder / (name + ".bin")).open("wb")
        self.directory = (folder / (name + ".idx")).open("wb")
        self.compressor = zstd.ZstdCompressor(level=level, write_checksum=True)
        self.count = 0
        self.pages = 0

    def add(self, first, data, n):
        self.directory.write(struct.pack("<QQ", first, self.data.tell()))
        self.data.write(self.compressor.compress(data))
        self.count += n
        self.pages += 1

    def finish(self):
        self.directory.write(struct.pack("<QQ", 2**53 - 1, self.data.tell()))
        self.data.close()
        self.directory.close()
        return {"rows": self.count, "pages": self.pages}


def dictionary(conn, folder, field, level):
    # Every label has its own ID. Coincident folds stay adjacent for retrieval.
    labels = (
        conn.execute(f"select distinct {field} from points")
        .fetchnumpy()[field]
        .tolist()
    )
    if "" not in labels:
        labels.append("")
    labels.sort(key=lambda s: (key(s, field), s))
    assert labels[0] == ""
    pages = Pages(folder, field, level)
    starts = []
    for offset in range(0, len(labels), PAGE):
        batch = labels[offset : offset + PAGE]
        if field in ("street", "number"):
            starts.append(key(batch[0], field))
        pages.add(offset, orjson.dumps(batch), len(batch))
    result = pages.finish()
    if starts:
        (folder / (field + ".json")).write_bytes(orjson.dumps(starts))
    mapping = pa.table(
        {"label": labels, "rank": np.arange(len(labels), dtype=np.uint32)}
    )
    conn.register("label_mapping", mapping)
    conn.execute(f"create or replace table dict_{field} as select * from label_mapping")
    conn.unregister("label_mapping")
    log(field, len(labels))
    return result


def shuffle(delta):
    zig = (delta << 1) ^ (-(delta >> 31))
    return zig.view("u1").reshape(*delta.shape, 4).swapaxes(-1, -2).copy()


def pack(pages, first, columns, *, postings=False):
    """Plane-shuffled deltas keep zero bytes and repeated IDs together for zstd."""
    n = len(first)
    assert pages.count % PAGE == 0
    for begin in range(0, n, 65536):
        end = min(n, begin + 65536)
        rows = end - begin
        size = ((rows + PAGE - 1) // PAGE) * PAGE
        ints = np.zeros((size // PAGE, len(columns), PAGE), dtype="<u4")
        for j, col in enumerate(columns):
            column = np.zeros(size, dtype="<u4")
            column[:rows] = col[begin:end]
            ints[:, j, :] = column.reshape(-1, PAGE)
        # Consecutive homonyms advance through the same street's page list.
        # A new street restarts its index at zero.
        if postings:
            same = ints[:, 1, 1:] == ints[:, 1, :-1]
            ints[:, 2, 1:] -= ints[:, 2, :-1] * same
            ints[:, :2, 1:] -= ints[:, :2, :-1]
        else:
            ints[:, :, 1:] -= ints[:, :, :-1]
        planes = shuffle(ints)
        for j, block in enumerate(planes):
            at = begin + j * PAGE
            pages.add(first[at], block, min(PAGE, n - at))


def aligned(reader):
    # The same compression boundaries are needed across parallel SQL plans.
    pending = []
    count = 0
    size = PAGE * 512
    for batch in reader:
        pos = 0
        while pos < len(batch):
            n = min(size - count, len(batch) - pos)
            pending.append(batch.slice(pos, n))
            pos += n
            count += n
            if count == size:
                yield pa.Table.from_batches(pending).combine_chunks().to_batches()[0]
                pending = []
                count = 0
    if pending:
        yield pa.Table.from_batches(pending).combine_chunks().to_batches()[0]


def quantize(x, y, flags, cell, q):
    """Only round isolated points; keep close neighbours and tile edges exact."""
    from scipy.spatial import cKDTree

    radius = 2 * (q // 2) * (2**0.5) * 0.01117
    radians = np.pi / 180e7
    cos = np.cos(y * radians)
    xyz = 6371000 * np.column_stack(
        (np.cos(x * radians) * cos, np.sin(x * radians) * cos, np.sin(y * radians))
    )
    tree = cKDTree(xyz, balanced_tree=False, compact_nodes=False)
    dist, _ = tree.query(xyz, k=[2], distance_upper_bound=radius, workers=4)
    dx, dy = x % STEP, y % STEP
    keep = (
        np.isfinite(dist[:, 0])
        | (cell == cell[0])
        | (cell == cell[-1])
        | (np.minimum(dx, STEP - dx) * cos * 0.01111 <= radius)
        | (np.minimum(dy, STEP - dy) * 0.01111 <= radius)
    )
    residual = keep.astype("u4") * (1 + x % q + q * (y % q))
    return x // q, y // q, (residual * 4 + flags).astype("u4")


def write_points(conn, folder, counts, level, quantum, adaptive):
    pages = Pages(folder, "points", level)
    # Neighbourhoods do not depend on an administrative boundary or country code.
    num = counts["points"]
    keys = np.empty(num, dtype=np.uint64)
    cities = np.empty(num, dtype=np.uint32)
    cols = ",".join(f"d{i}.rank as {field}" for i, field in enumerate(FIELDS))
    joins = " ".join(
        f"join dict_{field} d{i} on d{i}.label=p.{field}"
        for i, field in enumerate(FIELDS)
    )
    sql = f"""select ((x::bigint+1800000000)//{STEP}+
        (y::bigint+900000000)//{STEP}*{WIDTH})::ubigint as cell,
        x,y, {cols}, flags
        from points p {joins}
        order by cell,street,city,number,x,y,postcode,flags"""
    reader = conn.sql(sql).to_arrow_reader(batch_size=PAGE * 512)
    last = 0
    for batch in aligned(reader):
        cell, x, y, street, number, city, postcode, flags = [
            col.to_numpy() for col in batch.columns
        ]
        assert cell[0] >= last and np.all(cell[1:] >= cell[:-1]), (
            last,
            cell[0],
            cell[-1],
            np.flatnonzero(cell[1:] < cell[:-1])[:10],
        )
        last = cell[-1]
        start = pages.count
        keys[start : start + len(batch)] = (
            number.astype("uint64") * counts["street"] + street
        )
        cities[start : start + len(batch)] = city
        if adaptive:
            x, y, flags = quantize(x, y, flags, cell, quantum)
        else:
            x, y = x // quantum, y // quantum
        pack(pages, cell, [x, y, street, number, city, postcode, flags])
        if start % (PAGE * 512 * 32) == 0:
            log("points", pages.count)
    assert pages.count == num
    pages.finish()
    return keys, cities


def write_routes(folder, counts, terms, order, hints, level):
    # Factor each (point page, city hint) pair out of the house-specific
    # postings. A page shared by two localities can have several entries.
    routes = Pages(folder, "routes", level)
    size = counts["street"]
    assert counts["points"] <= PAGE * (1 << 24)
    pairs = ((order // PAGE) << 8) | hints
    unique, indices = np.unique(((terms % size) << 32) | pairs, return_inverse=True)
    starts = np.searchsorted(unique, np.arange(size + 1, dtype="u8") << 32)
    for a in range(0, size, PAGE):
        b = min(a + PAGE, size)
        # Index each street by word offset within this variable-length block.
        offsets = starts[a:b] - starts[a] + (b - a)
        words = np.concatenate(
            [offsets, unique[starts[a] : starts[b]] & 0xFFFFFFFF]
        ).astype("<u4")
        words[1:] -= words[:-1]
        routes.add(a, shuffle(words), b - a)
    counts["routes"] = routes.finish()["rows"]
    return indices, starts


def write_postings(folder, counts, keys, cities, level):
    pages = Pages(folder, "postings", level)
    size = counts["street"]
    keep = np.flatnonzero(keys % size).astype(np.uint32)
    log("sorting forward", len(keep))
    order = keep[np.argsort(keys[keep], kind="stable")]
    sorted_keys = keys[order]
    # A page, rather than a whole row ordinal, is enough to recover all
    # labels matching the query. For groups of 8+ homonyms, store one byte
    # of the locality ID to skip irrelevant pages. Always verify the label.
    common = np.zeros(len(order), dtype=bool)
    common[:-7] = sorted_keys[:-7] == sorted_keys[7:]
    for span in (1, 2, 4):
        common[span:] |= common[:-span]
    hints = np.zeros(len(order), dtype="u1")
    hints[common] = 1 + cities[order[common]] % 255
    indices, starts = write_routes(folder, counts, sorted_keys, order, hints, level)
    log("routes ready")
    for begin in range(0, len(order), PAGE * 512):
        end = begin + PAGE * 512
        terms = sorted_keys[begin:end]
        streets = terms % size
        pack(
            pages,
            terms,
            [terms // size, streets, indices[begin:end] - starts[streets]],
            postings=True,
        )
    counts["postings"] = pages.finish()["rows"]
    counts["noStreetOrPlace"] = len(keys) - counts["postings"]


def photon_source(release, e7=False):
    # Unlike the polygon import, keep every numbered centroid, even if
    # the dump supplies alternate localities or interpolated addresses.
    folder = Path("src/photon" if release == "261206" else f"src/photon-{release}")
    snapshot = folder / "planet.zst"
    if e7:
        folder /= "e7"
    manifest = orjson.loads((folder / "projected.json").read_bytes())
    parts = sorted(folder.glob("*.parquet"))
    rows = sum(pq.read_metadata(p).num_rows for p in parts)
    assert rows == manifest["rows"] and rows > 0
    missing = manifest.get("missing centre", 0)
    counts = {"input": rows + missing, "noGeometry": missing}
    factor = 1 if e7 else 10
    source = f"""select osm_id as id, type='N' as is_node,
        x*{factor} as x, y*{factor} as y, street, number, city, postcode, null::varchar as place
        from '{folder}/*.parquet'"""
    return (
        source,
        counts,
        {
            "release": release,
            "groups": len(parts),
            "available": len(parts),
            "inputSHA256": digest(snapshot),
            **({"inputDecimals": 7} if e7 else {}),
            "changesSHA256": None,
        },
    )


def map_source(args):
    available = pq.ParquetFile(SOURCE).num_row_groups
    groups = args.groups or available
    if args.changes:
        assert groups == available
    snapshot = digest(SOURCE)
    tmp = Path("scratch") / f"world-projection-{groups}-{snapshot}"
    tmp.mkdir(parents=True, exist_ok=True)
    counts = project(tmp, groups)
    log("projection ready", counts)
    return (
        f"select * from '{tmp}/*.parquet'",
        counts,
        {
            "groups": groups,
            "available": available,
            "inputSHA256": snapshot,
            "changesSHA256": digest(CHANGES) if args.changes else None,
        },
    )


def build(args):
    if args.photon and (args.groups or args.changes or args.out == "scratch/earth"):
        raise ValueError(
            "Give --photon its own --out and use every group without changes"
        )
    source, counts, metadata = (
        photon_source(args.photon, args.photon_e7) if args.photon else map_source(args)
    )
    folder = Path(args.out)
    folder.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(
        config={
            "threads": args.threads,
            "memory_limit": "36GB",
            "temp_directory": "scratch/duck-world",
            "preserve_insertion_order": True,
        }
    )
    if args.changes:
        con.execute(f"create view updates as select * from '{CHANGES}'")
        counts["replaced"] = con.execute(
            f"select count(*) from ({source}) orig semi join updates u on orig.is_node and orig.id=u.id"
        ).fetchone()[0]
        counts["updates"] = con.execute(
            "select count(*) from updates where x is not null"
        ).fetchone()[0]
        source = f"""{source} orig anti join updates u on orig.is_node and orig.id=u.id
             union all select id,true,x,y,street,number,city,postcode,place from updates where x is not null"""
    con.execute(f"""create table points as
        select x,y,coalesce(nullif(trim(street),''), trim(place), '') as street,
           trim(number) as number, coalesce(trim(city),'') as city,
           coalesce(trim(postcode),'') as postcode,
           (is_node::int + 2*((nullif(trim(street),'') is null and nullif(trim(place),'') is not null)::int))::utinyint as flags
        from ({source}) where x is not null and y is not null and nullif(trim(number),'') is not null""")
    counts["points"] = con.execute("select count(*) from points").fetchone()[0]
    counts["noNumberOrPosition"] = (
        counts["input"]
        - counts["noGeometry"]
        - counts.get("replaced", 0)
        + counts.get("updates", 0)
        - counts["points"]
    )
    log("cleaned", counts)
    export(con, folder, counts, args.level, args.quantum, metadata)


def export(con, folder, counts, level, quantum, source):
    assert quantum > 0 and STEP % quantum == 0
    for field in FIELDS:
        counts[field] = dictionary(con, folder, field, level)["rows"]
    assert counts["points"] < 2**32 and counts["street"] * counts["number"] < 2**53
    adaptive = quantum > 1 and "cc" not in source
    assert quantum <= 10000
    keys, cities = write_points(con, folder, counts, level, quantum, adaptive)
    con.close()
    write_postings(folder, counts, keys, cities, level)
    meta = dict(
        version=3,
        page=PAGE,
        width=WIDTH,
        step=STEP,
        quantum=quantum,
        adaptive=adaptive,
        neighbours=adaptive,
        counts=counts,
        **source,
    )
    (folder / "world.json").write_bytes(orjson.dumps(meta))
    log("finished", counts, sum(p.stat().st_size for p in folder.iterdir()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--groups", type=int)
    parser.add_argument("--out", default="scratch/earth")
    parser.add_argument("--level", type=int, default=6)
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--quantum", type=int, default=125)
    parser.add_argument("--changes", action="store_true")
    parser.add_argument("--photon", choices=("261206", "261220"))
    parser.add_argument("--photon-e7", action="store_true")
    args = parser.parse_args()
    if args.photon_e7 and not args.photon:
        parser.error("--photon-e7 needs a Photon release")
    build(args)
