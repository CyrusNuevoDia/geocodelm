"""Evaluate four hours of OSM creations after the serving engines were frozen.

Only prepare reads the network. Only the original blinded request contract
goes to replay.mjs. The source and all outputs stay outside serving indexes.
"""

import argparse
import subprocess
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path

import orjson
import osmium
from changes import ROOT, file_hash
from fresh import requests, score
from rivals import digest

SOURCE = ROOT / "src/prospective"
OUT = ROOT / "scratch/prospective"
URL = "https://planet.openstreetmap.org/replication/hour/000/125/"
START = datetime(2026, 12, 31, 23, tzinfo=UTC)
END = START + timedelta(hours=4)
INITIAL = 368
SCORER = {
    "rivals.py": "d6dc5a6dc504ea5aa38a2d8b77bb9710dacb614b82d4f9102cb9394e26e0013c",
    "fresh.py": "4b6d0ec899bfb1995a549b68739fd54d3d28315c6fa43cf645b4f11685b5415e",
}


def fetch(name, download):
    path = SOURCE / name
    if download and not path.is_file():
        partial = path.with_suffix(".partial")
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                "--max-time",
                "180",
                "-o",
                partial,
                URL + name,
            ],
            check=True,
        )
        partial.replace(path)
    return path


def window(download):
    files = []
    for i in range(5):
        name = str(INITIAL + i)
        state = (
            fetch(name + ".state.txt", download)
            .read_text()
            .replace("\\:", ":")
            .splitlines()
        )
        date = START + timedelta(hours=i)
        assert (
            "sequenceNumber=125" + name in state
            and f"timestamp={date:%Y-%m-%dT%H:%M:%SZ}" in state
        )
        if i:
            files.append(fetch(name + ".osc.gz", download))
    return files


def events(files):
    pool = osmium.io.ThreadPool(1)
    for path in files:
        for n in osmium.FileProcessor(path, osmium.osm.NODE, pool):
            if START <= n.timestamp < END:
                yield n


def extract(files):
    # Events may be grouped by operation. Resolve edits by version rather
    # than assuming a create always precedes its last edit in file order.
    born = {n.id: n.timestamp for n in events(files) if n.version == 1}
    latest = {}
    addressed = set()
    for n in events(files):
        if n.id not in born:
            continue
        number = n.tags.get("addr:housenumber")
        tagged = not n.deleted and (
            number is not None or n.tags.get("addr:housename") is not None
        )
        if tagged:
            addressed.add(n.id)
        elif n.version == 1:
            continue
        if n.id in latest and n.version <= latest[n.id][0]:
            continue
        record = None
        if tagged:
            assert n.location.valid()
            record = {
                "index": n.id,
                "x": n.location.x / 1e7,
                "y": n.location.y / 1e7,
                "street": n.tags.get("addr:street"),
                "number": number,
                "city": n.tags.get("addr:city"),
            }
        latest[n.id] = (n.version, n.deleted, record)
    stats = Counter()
    rows = []
    for key in sorted(addressed):
        _, deleted, row = latest[key]
        if deleted:
            stats["deleted"] += 1
        elif row is None:
            stats["removed"] += 1
        elif not all((row[k] or "").strip() for k in ("city", "number", "street")):
            stats["incomplete"] += 1
        else:
            row["q"] = f"{row['street']} {row['number']}, {row['city']}"
            row["hour"] = (
                born[key].replace(minute=0, second=0, microsecond=0).isoformat()
            )
            rows.append(row)
    assert stats.total() + len(rows) == len(addressed)
    groups = Counter(r["city"] for r in rows)
    info = {
        "files": {p.name: file_hash(p) for p in files},
        "start": START.isoformat(),
        "endExclusive": END.isoformat(),
        "newNodes": len(born),
        "addressed": len(addressed),
        "deleted": stats["deleted"],
        "removed": stats["removed"],
        "incomplete": stats["incomplete"],
        "usable": len(rows),
        "localityStrings": len(groups),
        "largestLocality": max(groups.values(), default=0),
        "hours": dict(sorted(Counter(r["hour"] for r in rows).items())),
    }
    return rows, info


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("prepare", "score"))
    prepare = p.parse_args().action == "prepare"
    for name, wanted in SCORER.items():
        assert file_hash(Path(__file__).with_name(name)) == wanted
    SOURCE.mkdir(exist_ok=True)
    OUT.mkdir(exist_ok=True)
    rows, info = extract(window(prepare))
    print(info)
    manifest = SOURCE / "manifest.json"
    if prepare and not manifest.exists():
        manifest.write_bytes(orjson.dumps(info, option=orjson.OPT_INDENT_2))
    assert info == orjson.loads(manifest.read_bytes()) and rows
    results = {
        k: {"source": info, "scores": {}, "model_sha256": {}, "inputs": {}}
        for k in ("osm", "augmented")
    }
    for direction in ("forward", "reverse"):
        text = b"".join(requests(rows, direction))
        path = OUT / (direction + ".jsonl")
        if prepare:
            path.write_bytes(text)
            continue
        assert text == path.read_bytes()
        for model, report in results.items():
            report["inputs"][direction] = digest(text)
            with (OUT / model / path.name).open("rb") as f:
                metrics, sha = score(rows, f)
            report["scores"][direction] = metrics
            report["model_sha256"][direction] = sha
    if not prepare:
        for model, report in results.items():
            (OUT / model / "scores.json").write_bytes(
                orjson.dumps(report, option=orjson.OPT_INDENT_2)
            )


if __name__ == "__main__":
    main()
