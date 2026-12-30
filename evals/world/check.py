"""Checks datasets/world before anything is drawn from it: lines per country against internet users, and whether the points are GeoNames'."""
import collections, json

users = json.load(open("datasets/world/users.json"))
iso = {}
for l in open("datasets/geonames/countryInfo.txt"):
    if l[0] != "#":
        f = l.split("\t")
        iso[f[4]] = f[0]
rows = [json.loads(l) for name in ("sites", "sites-more") for l in open(f"datasets/world/{name}.jsonl") if l.strip()]
iso |= {"Netherlands": "NL", "Turkey (Türkiye)": "TR", "Democratic Republic of the Congo": "CD", "The Gambia": "GM", "Palestinian Territories": "PS", "The Bahamas": "BS", "Côte d'Ivoire": "CI"}
by = collections.Counter(r["country"] for r in rows)
cities = collections.defaultdict(set)
for r in rows:
    cities[r["country"]].add(r.get("city"))
points = {(round(float(l.split("\t")[4]), 5), round(float(l.split("\t")[5]), 5)) for l in open("datasets/geonames-all/populated.tsv")}
same = sum((round(r["geoPoint"]["lat"], 5), round(r["geoPoint"]["lon"], 5)) in points for r in rows)
print(f"{len(rows)} lines, {len(by)} countries, {same / len(rows):.1%} of points are exactly a GeoNames settlement")
print("not an ISO name:", [(c, n) for c, n in by.most_common() if c not in iso])
have = collections.Counter()
for c, n in by.items():
    have[iso.get(c, c)] += n
print("top 50 by users:", [(u["country"], have[u["country"]]) for u in users[:50]])
print("latin only:", f"{sum(all(ord(ch) < 0x250 for ch in json.dumps(r, ensure_ascii=False)) for r in rows) / len(rows):.1%}")
