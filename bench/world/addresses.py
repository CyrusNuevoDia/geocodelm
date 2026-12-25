"""Turns the registry's location lines into searches: python3 bench/world/addresses.py

Writes data/world/addresses-{tuning,held}.jsonl. Cities are split whole, three lines a city at most, and a country's share is the square root of its internet users.
People typed the parts into separate boxes. We join them, in one of four ways chosen by a hash.
"""
import collections, hashlib, json, re

from gazetteer import Gazetteer

EACH = 2500
GONE = {"CS", "AN"}  # Countries that no longer exist.
users = {u["country"]: u["users"] for u in json.load(open("data/world/users.json"))} | {"TW": 21_700_000}
iso = {}
for l in open("data/geonames/countryInfo.txt"):
    if l[0] != "#":
        f = l.split("\t")
        iso[f[4]] = f[0]
iso |= {"Netherlands": "NL", "Turkey (Türkiye)": "TR", "Democratic Republic of the Congo": "CD", "The Gambia": "GM", "Palestinian Territories": "PS", "The Bahamas": "BS", "Côte d'Ivoire": "CI", "Czechia": "CZ", "Macau": "MO", "Timor-Leste": "TL", "Burma": "MM", "Côte d’Ivoire": "CI"}
key = lambda s: hashlib.sha256(f"world:{s}".encode()).hexdigest()
clean = lambda s: " ".join((s or "").split()).strip(" ,.")
# Many sites hide their name behind a number, and those say nothing a person would search for.
HIDDEN = re.compile(r"investigat|research site|clinical site|study site|local institution|\bsite\b|\d{3,}|\bfor additional\b|call center", re.I)

gazetteer = Gazetteer()
cities, unknown = collections.defaultdict(list), collections.Counter()
for name in ("sites", "sites-more"):
    for line in open(f"data/world/{name}.jsonl"):
        r = json.loads(line)
        code = iso.get(r["country"])
        if not code:
            unknown[r["country"]] += 1
            continue
        city, state, postcode = clean(r.get("city")), clean(r.get("state")), clean(r.get("zip"))
        facility = clean(r.get("facility"))
        facility = "" if HIDDEN.search(facility) or len(facility) > 90 else facility
        country = {"Turkey (Türkiye)": "Turkey"}.get(r["country"], r["country"])
        ways = [("city, country", [city, country])]
        if state and state.lower() != city.lower():
            ways.append(("city, state, country", [city, state, country]))
        if facility:
            ways += [("place, city, country", [facility, city, country]), ("place, city", [facility, city])]
        if postcode and re.search(r"\d", postcode):
            ways.append(("full address line", [p for p in (facility, f"{postcode} {city}", country) if p]))
        kind, parts = ways[int(key(line)[:8], 16) % len(ways)]
        g = r["geoPoint"]
        cities[code, f"{g['lat']},{g['lon']}"].append({"query": ", ".join(parts), "kind": kind, "country": code, "lat": g["lat"], "lng": g["lon"], "km": 25, "source": "hospital", "doubt": gazetteer.doubt(code, g["lat"], g["lon"], city, state)})

# Companies: the register has no coordinates, so the town must have a name that's clear within its country.
lost, companies = collections.Counter(), collections.defaultdict(list)
names = {v: k for k, v in reversed(iso.items())}
for line in open("data/world/companies.jsonl"):
    r = json.loads(line)
    code, city, lines = r["country"], clean(r["city"]), [clean(a) for a in r["addressLines"] or [] if clean(a)]
    if any(re.search(r"c/o|p\.? ?o\.? box", a, re.I) for a in lines) or not lines:
        lost["no street"] += 1
        continue
    where = gazetteer.only(code, city)
    if isinstance(where, str):
        lost[where] += 1
        continue
    postcode = clean(r["postalCode"])
    town = f"{postcode} {city}" if postcode else city
    kind, parts = [("street, town", [lines[0], city]), ("street, postcode, town", [lines[0], town]), ("whole address", [*lines, town, names.get(code, code)])][int(key(line)[:8], 16) % 3]
    text = ", ".join(parts)
    if len(text) <= 200:
        companies[code, f"{where[0]},{where[1]}"].append({"query": text, "kind": kind, "country": code, "lat": where[0], "lng": where[1], "km": 25, "source": "company", "doubt": gazetteer.also(code, *where, " ".join(lines))})
print("company addresses left out:", dict(lost))


def split(places, least):
    """Each half's searches by country. A town is whole in one half and gives three lines at most, except where a country has too few towns for that."""
    towns = collections.Counter(code for code, _ in places)
    halves = {"tuning": collections.defaultdict(list), "held": collections.defaultdict(list)}
    for (code, point), rows in places.items():
        few = towns[code] < 10
        different = list({r["query"].lower(): r for r in rows}.values())
        for i, r in enumerate(sorted(different, key=lambda r: key(r["query"]))[: 16 if few else 3]):
            half = i % 2 if few else int(key(f"{code} {point}")[:2], 16) % 2
            halves["held" if half else "tuning"][code].append((i, r))
    for half, by in halves.items():
        # The first line of every town comes before any second line.
        ordered = {c: [r for _, r in sorted(rows, key=lambda x: (x[0], key(x[1]["query"])))] for c, rows in by.items()}
        weight, left, take = {c: max(users.get(c, 0), 1e5) ** 0.5 for c in ordered}, EACH, {}
        while weight:
            scale = left / sum(weight.values())
            full = [c for c in weight if len(ordered[c]) <= weight[c] * scale]
            if not full:
                take |= {c: round(w * scale) for c, w in weight.items()}
                break
            for c in full:
                take[c] = len(ordered[c]); left -= take[c]; del weight[c]
        yield half, [r for c in sorted(ordered) for r in ordered[c][: max(take.get(c, 0), least)]]


both = collections.defaultdict(list)
for places, least in ((cities, 8), (companies, 8)):
    for half, rows in split(places, least):
        both[half] += rows
for half, rows in both.items():
    with open(f"data/world/addresses-{half}.jsonl", "w") as f:
        f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    count = collections.Counter(r["country"] for r in rows)
    print(half, len(rows), "searches,", len(count), "countries;", dict(collections.Counter(r["source"] for r in rows)), dict(collections.Counter(r["doubt"] for r in rows)), "not Latin", sum(any(ord(ch) > 0x370 for ch in r["query"]) for r in rows))
    print("  fewer than 5:", sorted(c for c in {*iso.values()} if count[c] < 5 and c not in GONE))
print("names without a code:", dict(unknown))
