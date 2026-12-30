"""Puts the two readings of the Bing searches together: python3 evals/world/searches.py <second|join>

second: writes datasets/world/read/again-<n>.tsv (id, market, place) for a second reader, who sees nothing of the first.
join:   writes datasets/world/searches-held.jsonl, with the reason in `doubt` where the two differ.
"""
import collections, glob, json, math, re, sys

READ = "datasets/world/read"
BATCHES = 4
market = {}
for path in glob.glob(f"{READ}/batch-*.tsv"):
    for line in open(path):
        id_, m, text = line.rstrip("\n").split("\t")
        market[id_] = m, text
first = {}
seen = set()
for path in sorted(glob.glob(f"{READ}/first-*.jsonl")):
    for line in open(path):
        r = json.loads(line)
        # A continent has no country, and the same place text from the same market is one search.
        same = market[r["id"]][0], " ".join(r["place"].lower().split())
        if re.fullmatch(r"[A-Z]{2}", r["country"] or "") and same not in seen:
            seen.add(same)
            first[r["id"]] = r


def km(a, b):
    p, q = math.radians(a["lat"]), math.radians(b["lat"])
    h = math.sin((q - p) / 2) ** 2 + math.cos(p) * math.cos(q) * math.sin(math.radians(b["lng"] - a["lng"]) / 2) ** 2
    return 12742 * math.asin(min(1, h**0.5))


if sys.argv[1] == "second":
    ids = sorted(first)
    for b in range(BATCHES):
        with open(f"{READ}/again-{b}.tsv", "w") as f:
            f.writelines(f"{i}\t{market[i][0]}\t{first[i]['place']}\n" for i in ids[b::BATCHES])
    print(len(ids), "places,", dict(collections.Counter(first[i]["size"] for i in ids)))
else:
    # How far a right answer may be from the truth. A country or region is right anywhere near its middle, which the geocoder and a reader place differently.
    area = {}
    for l in open("datasets/geonames/countryInfo.txt"):
        if l[0] != "#":
            f = l.split("\t")
            area[f[0]] = float(f[6] or 0)
    second = {r["id"]: r for path in glob.glob(f"{READ}/second-*.jsonl") for r in map(json.loads, open(path))}
    out, tally = [], collections.Counter()
    for id_, a in sorted(first.items()):
        b = second.get(id_)
        if not b:
            tally["not read twice"] += 1
            continue
        radius = max(25, math.sqrt(area.get(a["country"], 0) / math.pi))
        reach = {"country": radius, "region": min(max(100, radius / 3), 300)}.get(a["size"], 25)
        apart = km(a, b)
        doubt = None if apart <= reach and (a["country"] == b["country"]) else "readers differ"
        tally[doubt or "agree"] += 1
        middle = {k: (a[k] + b[k]) / 2 for k in ("lat", "lng")} if not doubt and abs(a["lng"] - b["lng"]) < 90 else a
        out.append({"query": a["place"], "kind": a["size"], "country": a["country"], "lat": round(middle["lat"], 4), "lng": round(middle["lng"], 4), "km": round(reach), "source": "web search", "doubt": doubt})
    with open("datasets/world/searches-held.jsonl", "w") as f:
        f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in out)
    print(len(out), "searches,", dict(tally), len({r["country"] for r in out}), "countries,", dict(collections.Counter(r["kind"] for r in out)))
