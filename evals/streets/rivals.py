"""Replay the published Capillary quality and reverse trials from the repository root.

Run 'prepare' once with network access. Only scratch/rivals/blind/ is runner input.
Use 'score' offline, optionally passing --model DIR containing forward.jsonl and
reverse.jsonl in input order. Each row is {id, hits: [{lon, lat, number?}], error?}.
"""

import argparse
import math
import re
import subprocess
import unicodedata
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path

import orjson
import zstandard

COMMIT = "465404fc5d2526605c274a747388d5d0e9b80d72"
URL = f"https://raw.githubusercontent.com/IchoTolotos/capillary/{COMMIT}/bench"
SOURCE = Path("datasets/streets/src/capillary")
OUT = Path("datasets/streets/scratch/rivals")
V3, DEC31 = "world-20261230", "world-20261231"
MANIFESTS = {
    V3: "f938eadda2b993ed1de115cbd339644e8ac86aad90f9e3bc44d76e565a5865f3",
    DEC31: "b9d22b5fbed40b1b1afdbd399fa36628e968ac704cc325b31426269f110383d3",
}
TRIALS = {
    "Capillary 0.14.0": (DEC31, "cap-701-quality", "cap-701-houses"),
    "Tachyon 0.2.21": (DEC31, "tac-311-quality", "tac-311-houses"),
    "Photon 1.3.0": (V3, "pho-301-quality", "pho-311-houses"),
}
POOLS = {"forward": "queries.jsonl", "reverse": "reverse.jsonl"}


def digest(data):
    return sha256(data).hexdigest()


def sources(download):
    """Trust the two pinned master manifests. Check cached files on every score."""
    hashes = {}

    def check(name, expected):
        path = SOURCE / name
        if download and not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            data = subprocess.check_output(
                ["curl", "-fsSL", "--retry", "3", f"{URL}/{name}"]
            )
            if digest(data) != expected:
                raise ValueError(f"Download hash mismatch: {name}")
            path.write_bytes(data)
        if digest(path.read_bytes()) != expected:
            raise ValueError(f"Cache hash mismatch: {name}")
        hashes[name] = expected
        return path

    for day, expected in MANIFESTS.items():
        manifest = check(f"{day}/SHA256SUMS", expected)
        entries = {}
        for line in manifest.read_text().splitlines():
            sha, name = line.split(maxsplit=1)
            entries[name.removeprefix("./")] = sha
        files = ["README.md", "REPORT.md"]
        if day == V3:
            files += [
                "METHODOLOGY.md",
                "code/load_v3.go",
                "code/analyze_v3.py",
                "derived_v3.json",
                "inputs/queries.jsonl",
                "inputs/reverse.jsonl",
            ]
        else:
            files += [
                "REPORT_TACHYON.md",
                "meta/artifacts.sha256",
                "summary_cap014_v2.json",
            ]
        for date, quality, houses in TRIALS.values():
            if date == day:
                files += [f"raw/{tag}/rows.jsonl.zst" for tag in (quality, houses)]
        for name in files:
            check(f"{day}/{name}", entries[name])
    return hashes


def trial(day, tag, direction):
    path = SOURCE / day / "raw" / tag / "rows.jsonl.zst"
    with zstandard.open(path, "rt", encoding="utf-8") as stream:
        rows = sorted(map(orjson.loads, stream), key=lambda row: row["ID"])
    phase, count, warmup = (
        ("quality", 12000, 0) if direction == "forward" else ("reverse", 6000, 200)
    )
    if [r["ID"] for r in rows] != list(range(count + warmup)):
        raise ValueError(f"Missing or duplicated request in {tag}")
    if [r["Phase"] for r in rows] != ["warmup"] * warmup + [phase] * count:
        raise ValueError(f"Unexpected phases in {tag}")
    measured = {r["Query"]: r for r in rows[warmup:]}
    if len(measured) != count:
        raise ValueError(f"Duplicate source query in {tag}")
    return measured


def blind(query):
    # Source IDs can encode metadata. Preserve them only on the evaluator side.
    opaque = digest(f"{COMMIT}:{query['id']}:{query['index']}".encode())
    if query["kind"] == "reverse":
        # load_v3.go sends %.7f coordinates to the house endpoint.
        return {"id": opaque, "lon": round(query["x"], 7), "lat": round(query["y"], 7)}
    return {"id": opaque, "q": query["q"]}


def corpus(direction, prepare):
    path = SOURCE / V3 / "inputs" / POOLS[direction]
    with path.open("rb") as stream:
        pool = list(map(orjson.loads, stream))
    if len(pool) != (66000 if direction == "forward" else 6000) or any(
        i != q["index"] for i, q in enumerate(pool)
    ):
        raise ValueError(f"Invalid source pool: {path}")
    runs = {}
    for engine, (day, quality, houses) in TRIALS.items():
        tag = quality if direction == "forward" else houses
        runs[engine] = trial(day, tag, direction)
    # Completion order varies. Use Capillary's request order and join by source index.
    indices = next(iter(runs.values())).keys()
    if any(rows.keys() != indices for rows in runs.values()):
        raise ValueError(f"Rivals have different {direction} queries")
    queries = [pool[i] for i in indices]
    inputs = [blind(q) for q in queries]
    if len({q["id"] for q in queries}) != len(queries) or len(
        {x["id"] for x in inputs}
    ) != len(inputs):
        raise ValueError(f"Duplicate {direction} ID")
    data = b"".join(
        orjson.dumps(row, option=orjson.OPT_APPEND_NEWLINE) for row in inputs
    )
    path = OUT / "blind" / f"{direction}.jsonl"
    if prepare:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    elif path.read_bytes() != data:
        raise ValueError(f"Blind inputs changed: {path}")
    metadata = {
        "n": len(queries),
        "sha256": digest(data),
        "query_set_sha256": digest(",".join(map(str, sorted(indices))).encode()),
        "ordered_source_ids_sha256": digest(orjson.dumps([q["id"] for q in queries])),
    }
    return queries, runs, metadata


# Follow analyze_v3.py, including trim/casefold on *raw* numbers and no NFKC.
SUFFIX = re.compile(r"(?:號|号|番地|番|번지|호)$")


def forms(raw):
    head = SUFFIX.sub("", re.split("[,;]", raw, 1)[0].strip()).strip()
    values = {raw, head}
    if "/" in head:
        values.add(SUFFIX.sub("", head.rsplit("/", 1)[1].strip()).strip())
    return values - {""}


def distance(query, lon, lat):
    x, y, a, b = map(math.radians, (query["x"], query["y"], lon, lat))
    h = (
        math.sin((y - b) / 2) ** 2
        + math.cos(y) * math.cos(b) * math.sin((x - a) / 2) ** 2
    )
    return 12742000 * math.asin(math.sqrt(min(1, h)))


def outcome(query, hits, failed=False, incomplete=False, dropped=False):
    has_house = "number" in query
    counts = Counter(
        n=1, house_n=int(has_house), drops=int(dropped), incomplete=int(incomplete)
    )
    if failed:
        counts["fail"] = 1
        return counts
    if not hits:
        counts["empty"] = 1
        return counts
    counts["with_result"] = 1
    # All synthetic misses stay in the overall denominator. Empty is never a top-k hit.
    if query["kind"] == "miss":
        counts["false_positives"] = 1
        return counts
    if has_house:
        want = query["number"].strip().casefold()
        wanted = forms(want)
    for rank, (lon, lat, number) in enumerate(hits[:5], 1):
        if distance(query, lon, lat) > (100 if has_house else 5000):
            continue
        counts["top5"] = 1
        if rank == 1:
            counts["top1"] = 1
        if has_house:
            raw = (number or "").strip().casefold()
            if raw == want:
                counts["house5"] = 1
                if rank == 1:
                    counts["house1"] = 1
            if forms(raw) & wanted:
                counts["house5_norm"] = 1
                if rank == 1:
                    counts["house1_norm"] = 1
    return counts


FIELDS = (
    "n",
    "top1",
    "top5",
    "house_n",
    "house1",
    "house5",
    "house1_norm",
    "house5_norm",
    "fail",
    "empty",
    "with_result",
    "drops",
    "incomplete",
    "false_positives",
)


def summarize(queries, outcomes):
    totals = defaultdict(Counter)
    for query, counts in zip(queries, outcomes, strict=True):
        kind = query["kind"]
        totals["all"].update(counts)
        totals[kind].update(counts)
        if query.get("cc") == "KR":
            totals["KR"].update(counts)
            totals["KR-" + kind].update(counts)
    return {k: {key: c[key] for key in FIELDS} for k, c in sorted(totals.items())}


def rival_outcome(query, row):
    return outcome(
        query,
        [h[3:6] for h in row["Hits"] or []],
        bool(row["Error"]) or row["Status"] != 200,
        row["Incomplete"],
        not row["Sent"],
    )


def model_outcomes(queries, data):
    for i, (query, line) in enumerate(zip(queries, data.splitlines(), strict=True), 1):
        row = orjson.loads(line)
        if not isinstance(row, dict) or row.get("id") != blind(query)["id"]:
            raise ValueError(f"Wrong model ID or request order on line {i}")
        hits, error = row.get("hits"), row.get("error", "")
        if (
            not isinstance(hits, list)
            or len(hits) > 5
            or not isinstance(error, str)
            or (error and hits)
        ):
            raise ValueError(f"Invalid model response on line {i}")
        candidates = []
        for hit in hits:
            if not isinstance(hit, dict):
                raise TypeError(f"Invalid candidate on line {i}")
            x, y, number = hit.get("lon"), hit.get("lat"), hit.get("number")
            if (
                type(x) not in (int, float)
                or not -180 <= x <= 180
                or type(y) not in (int, float)
                or not -90 <= y <= 90
                or (number is not None and not isinstance(number, str))
            ):
                raise ValueError(f"Invalid candidate on line {i}")
            candidates.append((x, y, number))
        yield outcome(query, candidates, bool(error))


def published_trials():
    # There is no machine-readable per-category Tachyon summary at this commit.
    capillary = orjson.loads((SOURCE / DEC31 / "summary_cap014_v2.json").read_bytes())
    photon = orjson.loads((SOURCE / V3 / "derived_v3.json").read_bytes())
    return {**capillary, **{t["tag"]: t for t in photon if t["engine"] == "pho"}}


def check_summary(tag, phase, scores, metadata, published):
    expected = published[tag]["phases"][phase]
    if metadata["query_set_sha256"] != expected["query_set_sha256"]:
        raise ValueError(f"Published query set differs in {tag}")
    actual = {
        k: Counter(
            {m: n for m, n in v.items() if m not in ("house_n", "false_positives")}
        )
        for k, v in scores.items()
    }
    if actual != {k: Counter(v) for k, v in expected["quality"].items()}:
        raise ValueError(f"Published category counts differ in {tag}")


def timing(rows, phase):
    # Official all-request latency includes scheduling lag and timeout penalties.
    penalty = 10000 if phase == "quality" else 2000
    times = sorted(
        (r["Done"] - r["Due"]) / 1e6
        if r["Status"] == 200 and not r["Error"]
        else penalty
        for r in rows.values()
    )
    return {f"p{p}": times[math.ceil(len(times) * p / 100) - 1] for p in (50, 95, 99)}


def development():
    """Sample by ID only after excluding the scored texts, places and neighborhoods."""
    forward = corpus("forward", False)[0]
    held = forward + corpus("reverse", False)[0]

    def text(s):
        return "".join(
            c for c in unicodedata.normalize("NFKC", s).casefold() if c.isalnum()
        )

    def label(q):
        if "number" in q:
            return (text(q["street"]), text(q["city"]))
        return text(q.get("name", ""))

    # Latitude bounds cheaply exclude points that cannot be inside the great-circle radius.
    points = sorted((q["y"], q["x"]) for q in held if "x" in q)
    latitudes = [y for y, x in points]

    def near_held(q):
        radius = 100 if "number" in q else 5000
        delta = math.degrees(radius / 6371000)
        left = bisect_left(latitudes, q["y"] - delta)
        right = bisect_right(latitudes, q["y"] + delta)
        return any(distance(q, x, y) <= radius for y, x in points[left:right])

    seen = {text(q["q"]) for q in forward}
    labels = {label(q) for q in held if "x" in q}
    remaining = Counter(q["kind"] for q in forward)
    with (SOURCE / V3 / "inputs" / POOLS["forward"]).open("rb") as stream:
        pool = sorted(map(orjson.loads, stream), key=lambda q: digest(q["id"].encode()))
    selected = []
    for q in pool:
        if not remaining[q["kind"]]:
            continue
        key = text(q["q"])
        if not key or key in seen or label(q) in labels or ("x" in q and near_held(q)):
            continue
        seen.add(key)
        remaining[q["kind"]] -= 1
        selected.append(orjson.dumps(q, option=orjson.OPT_APPEND_NEWLINE))
    if any(remaining.values()):
        raise ValueError(f"Insufficient disjoint development rows: {remaining}")
    path = OUT / "dev.jsonl"
    path.write_bytes(b"".join(selected))
    print(path, len(selected), "SHA-256", digest(path.read_bytes()))


def paired(queries, ours, rival, direction):
    # The datasets are paired. Count changes on the same request, rather
    # than treating the two engines as independent samples.
    fields = (
        [("address", "house1_norm"), ("all", "top1"), ("all", "top5")]
        if direction == "forward"
        else [("all", "house1_norm")]
    )
    comparisons = {}
    for category, field in fields:
        tally = {"win": 0, "loss": 0, "both": 0, "neither": 0}
        for q, a, b in zip(queries, ours, rival, strict=True):
            if category != "all" and category != q["kind"]:
                continue
            key = (
                ("both" if b[field] else "win")
                if a[field]
                else ("loss" if b[field] else "neither")
            )
            tally[key] += 1
        comparisons[category + "." + field] = tally
    return comparisons


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser(
        "prepare", help="fetch and verify sources, then export blind requests"
    )
    commands.add_parser("dev", help="export a separate labeled forward development set")
    score = commands.add_parser("score", help="verify sources and score offline")
    score.add_argument("--out", type=Path, default=OUT / "scores.json")
    score.add_argument(
        "--model",
        type=Path,
        help="directory with ordered forward.jsonl and reverse.jsonl",
    )
    args = cli.parse_args()
    prepare = args.command == "prepare"
    report = {
        "commit": COMMIT,
        "source": URL,
        "sha256": sources(prepare),
        "inputs": {},
        "trials": TRIALS,
        "scores": defaultdict(dict),
        "published_http_ms": defaultdict(dict),
        "model_sha256": {},
        "paired": defaultdict(dict),
    }
    if args.command == "dev":
        development()
        return
    published = published_trials()
    for direction in POOLS:
        queries, runs, metadata = corpus(direction, prepare)
        report["inputs"][direction] = metadata
        print(direction, metadata["n"], "blind SHA-256", metadata["sha256"])
        if prepare:
            continue
        phase = "quality" if direction == "forward" else "reverse"
        reference = {}
        for engine, rows in runs.items():
            _, quality, houses = TRIALS[engine]
            tag = quality if phase == "quality" else houses
            reference[engine] = [rival_outcome(q, rows[q["index"]]) for q in queries]
            scores = summarize(queries, reference[engine])
            if tag in published:
                check_summary(tag, phase, scores, metadata, published)
            report["scores"][engine][direction] = scores
            report["published_http_ms"][engine][direction] = timing(rows, phase)
        if args.model:
            data = (args.model / f"{direction}.jsonl").read_bytes()
            report["model_sha256"][direction] = digest(data)
            ours = list(model_outcomes(queries, data))
            report["scores"]["geocodelm"][direction] = summarize(queries, ours)
            for engine, rival in reference.items():
                report["paired"][engine][direction] = paired(
                    queries, ours, rival, direction
                )
    if not prepare:
        path = args.out
        path.write_bytes(
            orjson.dumps(report, option=orjson.OPT_INDENT_2 | orjson.OPT_APPEND_NEWLINE)
        )
        print(path)


if __name__ == "__main__":
    main()
