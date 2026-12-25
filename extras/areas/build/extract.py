"""Reads the full GeoNames dump once and writes what the index needs to data/areas.

    cloud/run cpu=4 memory=24 minutes=15 note=build-areas -- 'python extras/areas/build/extract.py'

areas.jsonl  one country or first-level region a line: names, population, GeoNames' own point
points.npz   for each area, where GeoNames has something on land there: all of it, and settlements alone
"""
import io, json, os, subprocess, sys
from array import array

import numpy as np

DATA, OUT = "data/geonames", "data/areas"
os.makedirs(OUT, exist_ok=True)

wanted, regions = {}, {}
for line in open(f"{DATA}/countryInfo.txt", encoding="utf8"):
    c = line.rstrip("\n").split("\t")
    if line.startswith("#") or c[0] in ("AN", "CS"):  # two that no longer exist
        continue
    wanted[int(c[16])] = {"kind": "country", "country": c[0], "code": "", "name": c[4], "iso3": c[1], "population": int(c[7] or 0), "km2": float(c[6] or 0)}
for line in open(f"{DATA}/admin1CodesASCII.txt", encoding="utf8"):
    code, name, plain, id = line.rstrip("\n").split("\t")
    country, code = code.split(".", 1)
    wanted[int(id)] = {"kind": "region", "country": country, "code": code, "name": name, "population": 0, "km2": 0}
    regions[country, code] = int(id)
countries = {a["country"]: id for id, a in wanted.items() if a["kind"] == "country"}

everything, settled = {}, {}
unzip = subprocess.Popen(["unzip", "-p", "data/geonames-all/allCountries.zip", "allCountries.txt"], stdout=subprocess.PIPE, bufsize=1 << 22)
for line in io.TextIOWrapper(unzip.stdout, encoding="utf8", newline="\n"):
    c = line.split("\t")
    id = int(c[0])
    area = wanted.get(id)
    if area:
        area |= {"own": c[1], "plain": c[2], "names": [n for n in c[3].split(",") if n], "lat": float(c[4]), "lng": float(c[5]), "feature": c[7]}
        area["population"] = area["population"] or int(c[14] or 0)
    if c[6] in "HU" or not c[8]:  # water and the sea floor
        continue
    at = (float(c[4]), float(c[5]))
    for owner in (countries.get(c[8]), regions.get((c[8], c[10]))):
        if owner is None:
            continue
        everything.setdefault(owner, array("f")).extend(at)
        if c[6] == "P":
            settled.setdefault(owner, array("f")).extend(at)

with open(f"{OUT}/areas.jsonl", "w", encoding="utf8") as out:
    for id, a in wanted.items():
        if "names" not in a:
            print("not in the dump:", id, a["country"], a["name"])
            a |= {"own": a["name"], "plain": a["name"], "names": [], "lat": None, "lng": None, "feature": ""}
        out.write(json.dumps({"id": id} | a, ensure_ascii=False) + "\n")
np.savez(f"{OUT}/points.npz", **{f"{kind}{id}": np.array(p, np.float32).reshape(-1, 2) for kind, found in (("all", everything), ("town", settled)) for id, p in found.items()})
print(len(wanted), "areas,", sum(a["kind"] == "country" for a in wanted.values()), "of them countries,", sum(len(a["names"]) for a in wanted.values()), "other names")
print("without a point:", [a["country"] + " " + a["name"] for id, a in wanted.items() if id not in everything])
