"""Read every serialized street route back against the unsorted home records."""

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np
from index_names import BASE, ROW, digest


def check_shard(rows, slots, groups, cuts, offset):
    # Reconstruct street and number boundaries without the builder's ranking.
    # One result per hashed key must point to a block that actually supplied it.
    a = rows[np.lexsort((rows["number"], rows["street"], rows["bucket"]))]
    street = np.ones(len(a), dtype=bool)
    street[1:] = (a["bucket"][1:] != a["bucket"][:-1]) | (
        a["street"][1:] != a["street"][:-1]
    )
    counts = np.bincount(a["bucket"][street], minlength=65536)
    assert np.array_equal(np.diff(slots), counts)
    assert np.array_equal(groups[:, 0], a["street"][street])
    key = street.copy()
    key[1:] |= a["number"][1:] != a["number"][:-1]
    first = np.flatnonzero(key)
    index = np.cumsum(street[key], dtype=np.uint64) - 1
    target = groups[index, 1]
    routed = target & 0x7FFFFFFF
    multi = np.flatnonzero(groups[:, 1] < 2**31)
    longest = 0
    if len(multi):
        pointers = groups[multi, 1]
        sizes = cuts[pointers, 0]
        assert (sizes >= 2).all()
        assert np.array_equal(pointers, offset + np.cumsum(sizes) - sizes)
        count = int(sizes.sum())
        # A sorted (street ordinal, number) table lets us decode the runs in
        # one pass independently of the runtime binary search.
        starts = cuts[offset : offset + count, 0].astype(np.uint64)
        starts[pointers - offset] = 0
        starts |= np.repeat(multi.astype(np.uint64), sizes) << 32
        assert (starts[1:] > starts[:-1]).all()
        dynamic = target < 2**31
        requested = (index[dynamic] << 32) | a["number"][first[dynamic]]
        pos = np.searchsorted(starts, requested, side="right") - 1
        assert (np.bincount(pos, minlength=count) > 0).all()
        routed[dynamic] = cuts[pos + offset, 1]
        offset += count
        longest = int(sizes.max())
    same = a["block"] == np.repeat(routed, np.diff(first, append=len(a)))
    if len(first):
        assert np.logical_or.reduceat(same, first).all()
    return (
        Counter(
            rows=len(a),
            keys=len(first),
            streets=len(groups),
            rowsInSelectedBlock=int(same.sum()),
            multiBlockKeys=int(np.logical_or.reduceat(~same, first).sum()),
        ),
        offset,
        longest,
    )


def verify(parts, directory):
    report = json.loads((directory / "names.json").read_bytes())
    meta = json.loads((parts / "parts.json").read_bytes())
    for k, v in meta.items():
        assert report[k] == v
    for name, info in report["files"].items():
        assert digest(directory / name) == info["sha256"]
    slots = np.fromfile(directory / "streets.idx", dtype="<u4")
    groups = np.fromfile(directory / "streets.bin", dtype="<u4").reshape(-1, 2)
    cuts = np.fromfile(directory / "changes.bin", dtype="<u4").reshape(-1, 2)
    blocks = np.fromfile(directory / "blocks.idx", dtype="<u2").reshape(-1, 4)
    assert len(slots) == 2**22 + 1 and slots[0] == 0 and slots[-1] == len(groups)
    assert len(blocks) == meta["counts"]["blocks"]
    assert len(cuts) == report["changes"]
    largest = int(blocks[:, 1].max())
    widest = int(np.diff(slots).max())
    assert widest == report["maxBucket"]
    offset = longest = 0
    total = Counter()
    for shard in range(64):
        local = slots[shard * 65536 : (shard + 1) * 65536 + 1]
        stats, offset, runs = check_shard(
            np.fromfile(parts / f"{shard}.rows", dtype=ROW),
            local,
            groups[local[0] : local[-1]],
            cuts,
            offset,
        )
        longest = max(longest, runs)
        total += stats
        if shard % 8 == 7:
            print(shard + 1, total["rows"], total["keys"], flush=True)
    assert offset == len(cuts)
    assert total["rows"] == meta["counts"]["osm"] + meta["counts"]["register"]
    assert total["keys"] == report["keys"] and total["streets"] == len(groups)
    # At most two initial runs, one row per bisection, and 16 remaining
    # rows. Only the first spelling/parse gets this guarantee.
    remaining = max(0, longest - 2)
    probes = 0
    while remaining > 16:
        remaining //= 2
        probes += 1
    overhead = 8 + 8 * widest + 16 + 8 * probes + 128 + 8
    return dict(
        total,
        maxRuns=longest,
        maxBucket=widest,
        largestFile=largest,
        oneKeyByteBound=largest + overhead,
        source=digest(directory / "names.json"),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parts", type=Path, nargs="?", default=BASE / "name-parts")
    parser.add_argument("folder", type=Path, nargs="?", default=BASE / "blocks")
    args = parser.parse_args()
    result = verify(args.parts, args.folder)
    print(result)
    (args.folder / "routes.json").write_text(json.dumps(result, indent=2) + "\n")
