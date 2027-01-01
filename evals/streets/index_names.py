"""Choose a home block for each stored address and compact adjacent house numbers."""

import argparse
import hashlib
import json
from pathlib import Path
from shutil import copyfile

import numpy as np

ROW = np.dtype(
    [
        ("bucket", "<u2"),
        ("rank", "<u2"),
        ("street", "<u4"),
        ("number", "<u4"),
        ("block", "<u4"),
    ]
)
FILES = ("streets.idx", "streets.bin", "changes.bin", "blocks.idx")
BASE = Path("datasets/streets/scratch")


def changes(*columns):
    starts = np.zeros(len(columns[0]), dtype=bool)
    if len(starts):
        starts[0] = True
    for col in columns:
        starts[1:] |= col[1:] != col[:-1]
    return starts


def winners(data):
    slot, rank, street, number, block = (data[k] for k in ROW.names)
    # Prioritize the source, then local support among equally ranked records.
    # Use the nearest matching town only to resolve ties between blocks.
    tier = rank >> 13
    order = np.lexsort((rank, block, tier, number, street, slot))
    first = np.flatnonzero(
        changes(slot[order], street[order], number[order], tier[order], block[order])
    )
    counts = np.diff(first, append=len(data))
    candidates = order[first]
    choice = candidates[
        np.lexsort(
            (
                block[candidates],
                rank[candidates],
                -counts,
                tier[candidates],
                number[candidates],
                street[candidates],
                slot[candidates],
            )
        )
    ]
    return data[choice[changes(slot[choice], street[choice], number[choice])]]


def compact(data, offset):
    keys = winners(data)
    street = changes(keys["bucket"], keys["street"])
    new = street | changes(keys["block"])
    starts = np.flatnonzero(street[new])
    sizes = np.diff(starts, append=np.count_nonzero(new))
    multi = sizes > 1
    route = keys["block"][new]
    groups = np.column_stack((keys["street"][street], route[starts] | 0x80000000))
    # The high bit distinguishes a direct block ID from a change-list offset.
    cuts = np.column_stack((keys["number"][new], route))
    cuts[starts, 0] = sizes
    cuts = cuts[np.repeat(multi, sizes)]
    begin = np.cumsum(sizes[multi]) - sizes[multi]
    assert offset + len(cuts) < 2**31
    groups[multi, 1] = offset + begin
    counts = np.bincount(keys["bucket"][street], minlength=1 << 16)
    return counts, groups, cuts, len(keys)


def digest(path):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def build(parts, out):
    meta = json.loads((parts / "parts.json").read_bytes())
    counts = meta["counts"]
    rows = n_streets = n_cuts = n_keys = 0
    slots = []
    copyfile(parts / "blocks.idx", out / "blocks.idx")
    with (
        (out / "streets.bin").open("wb") as groups,
        (out / "changes.bin").open("wb") as cuts,
    ):
        for shard in range(64):
            data = np.fromfile(parts / f"{shard}.rows", dtype=ROW)
            sizes, index, steps, k = compact(data, n_cuts)
            slots.append(sizes)
            index.astype("<u4", copy=False).tofile(groups)
            steps.astype("<u4", copy=False).tofile(cuts)
            rows += len(data)
            n_keys += k
            n_streets += len(index)
            n_cuts += len(steps)
            if (shard + 1) % 8 == 0:
                print(shard + 1, rows, n_keys, n_streets, n_cuts, flush=True)
    assert rows == counts["osm"] + counts["register"]
    assert counts["owned"] == rows + sum(
        counts[k] for k in ("missingStreet", "missingNumber", "missingCity")
    )
    starts = np.cumsum(np.r_[0, np.concatenate(slots)])
    assert starts[-1] == n_streets < 2**32
    starts.astype("<u4").tofile(out / "streets.idx")
    files = {
        name: {"bytes": (out / name).stat().st_size, "sha256": digest(out / name)}
        for name in FILES
    }
    meta.update(
        keys=n_keys,
        streets=n_streets,
        changes=n_cuts,
        maxBucket=int(np.diff(starts).max()),
        files=files,
        bytes=sum(row["bytes"] for row in files.values()),
    )
    (out / "names.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(meta, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("parts", type=Path, nargs="?", default=BASE / "name-parts")
    parser.add_argument("out", type=Path, nargs="?", default=BASE / "blocks")
    args = parser.parse_args()
    build(args.parts, args.out)
