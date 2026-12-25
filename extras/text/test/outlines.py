"""python extras/text/test/outlines.py   Checks the tuning half's truths by another route: Overture's outlines, which GeoNames didn't draw.

For every town in it, the point has to lie in the right country, and in or beside an area that Overture gives the same name.
"""
import json, random, sys, unicodedata
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "reverse/labels"))
from labels import Labels

fold = lambda s: "".join(c if c.isalnum() else " " for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c)).lower().split()
truths = {}
for line in (REPO / "data/text-test/tuning.jsonl").read_text().splitlines():
    row = json.loads(line)
    for p in row["places"] if row["test"] == "text" else [row | {"name": row["text"]}]:
        said = row["text"][p["start"]:p["end"]] if row["test"] == "text" else row["text"]
        truths.setdefault((p["lat"], p["lng"]), {"said": set(), "name": p["name"], "country": p["country"], "test": row["kind"] if row["test"] == "shared" else "text"})["said"].add(said)

labels = Labels()
points = list(truths)
lat, lng = [a for a, _ in points], [b for _, b in points]
country = labels.country_layer.containing(lat, lng)
towns = labels.town_layer.containing(lat, lng, most=4)
tally, wrong = {}, []
for at, (t, c, nested) in enumerate(zip(truths.values(), country, towns)):
    codes = labels.countries[c]["accepted"] if c >= 0 else []
    named = [labels.towns[i] for i in nested if i >= 0]
    names = {" ".join(fold(n)) for area in named for n in [area["name"], *area["names"]]}
    same = any(" ".join(fold(s)) in names for s in [*t["said"], t["name"]])
    group = tally.setdefault("shared names" if t["test"] != "text" else "texts", [0, 0, 0, 0])
    group[0] += 1
    group[1] += t["country"] in codes
    group[2] += bool(named)
    group[3] += same
    if t["country"] not in codes:
        wrong.append((*sorted(t["said"]), t["country"], codes, points[at]))
for group, (n, right, area, same) in tally.items():
    print(f"{group}: {n} different towns. In the right country {right}. Inside some mapped town area {area}, and one of those areas has the name {same}")
print("Not in the right country:", *wrong[:40], sep="\n   ")
