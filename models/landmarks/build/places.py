"""Says which country's pack a sight goes into: python3 models/landmarks/build/places.py

datasets/sights/placed.tsv: item, lat, lng, views, group, country. GeoNames' country at the nearest town, unless Wikidata names another one and that one has a town near too.
"""
import collections, gzip, math

D = "datasets/sights"
CELL, LEAST = 0.2, 200  # degrees, and the page views below which no sight is ever stored
# Packs of their own that Wikidata counts to the state they belong to.
PARTS = {"US": "PR GU VI AS MP UM", "CN": "HK MO", "FR": "GP MQ RE GF YT PM NC PF WF BL MF TF", "GB": "GI FK BM KY VG TC AI MS SH IM JE GG IO GS PN", "NL": "AW CW SX BQ", "DK": "GL FO", "NO": "SJ BV", "FI": "AX", "AU": "CX CC NF HM", "NZ": "CK NU TK"}
state = {p: s for s, ps in PARTS.items() for p in ps.split()}
said = collections.defaultdict(set)
for n, l in enumerate(gzip.open(f"{D}/countries.tsv.gz", "rt")):
    if n:
        i, c = l.rstrip("\n").split("\t")
        said[i].add(c.strip('"'))
towns = collections.defaultdict(list)
for l in open("datasets/geonames/cities500.txt"):
    f = l.split("\t")
    towns[int(float(f[4]) // CELL), int(float(f[5]) // CELL)].append((float(f[4]), float(f[5]), f[8]))
tally = collections.Counter()
with open(f"{D}/placed.tsv", "w") as out:
    for l in open(f"{D}/kept.tsv"):
        i, lat, lng, views, _, group, _ = l.rstrip("\n").split("\t")
        y, x = float(lat), float(lng)
        if int(views) < LEAST:
            continue
        near, count = {}, 0
        cos = math.cos(math.radians(y))
        cy, cx = int(y // CELL), int(x // CELL)
        for ring in range(8):
            for dy in range(-ring, ring + 1):
                for dx in range(-ring, ring + 1) if abs(dy) == ring else (-ring, ring):
                    for a, b, c in towns.get((cy + dy, cx + dx), ()):
                        count += 1
                        d = math.hypot(a - y, (b - x) * cos)
                        if d < near.get(c, 9):
                            near[c] = d
            if count >= 12 and ring:
                break
        agreed = [c for c in near if c in said[i] or state.get(c) in said[i]]
        # A sovereign state's own overseas part is nearer than the state itself.
        country = min(agreed, key=near.get) if agreed else min(said[i]) if said[i] else min(near, key=near.get) if near else "AQ" if y < -60 else None
        tally["agreed" if agreed else "wikidata only" if said[i] else "nearest" if near else "nowhere"] += 1
        if country:
            out.write(f"{i}\t{lat}\t{lng}\t{views}\t{group}\t{country}\n")
print(tally)
