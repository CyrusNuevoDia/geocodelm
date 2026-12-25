"""Checks the truths by routes that don't go through GeoNames or our own writer. Prints totals for the held half, never its rows.

    cloud/run note=test-areas -- 'node extras/areas/test/cldr.ts > /tmp/cldr.json && python extras/areas/test/check.py /tmp/cldr.json'

1. Country names: the browser's own list (CLDR, by way of Intl.DisplayNames) gives the same text for the same country.
2. Regions: Overture's own name for the outline GeoNames' region was joined to is among the names we accept.
3. Coordinates: this second reader, written apart from coordinates.ts, gets the same position from the text.
"""
import json, math, re, sys, unicodedata
from collections import Counter
from urllib.parse import unquote

OUT = "data/areas-test/"
fold = lambda s: " ".join("".join(c if unicodedata.category(c)[0] in "LNM" else " " for c in unicodedata.normalize("NFKD", s).lower() if not 0x300 <= ord(c) <= 0x36F).split())
areas = {a["id"]: a for a in json.load(open(OUT + "areas.json"))}
halves = {h: [json.loads(l) for l in open(OUT + h + ".jsonl")] for h in ("tuning", "held")}

cldr = {}
for code, names in json.load(open(sys.argv[1])).items():
    for name in names:
        cldr.setdefault(fold(name), set()).add(code)


def position(text):
    text = unquote(text).replace("\u2212", "-")
    for pin in (r"!3d(-?[\d.]+)!4d(-?[\d.]+)", r"@(-?[\d.]+),(-?[\d.]+)", r"[?&](?:q|ll|query)=(-?[\d.]+),(-?[\d.]+)", r"#map=\d+/(-?[\d.]+)/(-?[\d.]+)", r"geo:(-?[\d.]+),(-?[\d.]+)"):
        if m := re.search(pin, text):
            return float(m[1]), float(m[2])
    text = re.sub(r"(\d),(\d{4,5})(?!\d)", r"\1.\2", text)
    text = re.sub(r"la?t: |lng: ", "", text)
    numbers = [float(n) for n in re.findall(r"-?\d+(?:\.\d+)?", text)]
    letters = re.findall(r"[NSEW]", text)
    if len(numbers) % 2:
        return None
    half = len(numbers) // 2
    pair = [sum(v / 60**i for i, v in enumerate(part)) for part in (numbers[:half], numbers[half:])]
    if letters:
        pair = [-v if l in "SW" else v for v, l in zip(pair, letters)]
        if letters[0] in "EW":
            pair.reverse()
    return tuple(pair)


for half, rows in halves.items():
    tally, faults = Counter(), []
    for r in rows:
        kind, fair = r["kind"], r["fair"]
        if kind.startswith("coordinates"):
            got = position(r["query"])
            ok = got and math.dist(got, (fair[0]["lat"], fair[0]["lng"])) < 1e-4
            tally["coordinates", "agree" if ok else "differ"] += 1
            if not ok:
                faults.append((r["query"], got))
        elif fair and "area" in fair[0] and "hint" not in kind and not r.get("options"):
            codes = {areas[f["area"]]["country"] for f in fair if "area" in f and areas[f["area"]]["kind"] == "country"}
            said = cldr.get(fold(r["query"]))
            if codes:
                verdict = "not in CLDR" if not said else "agree" if said & codes else "differ"
                tally["country names", verdict] += 1
                if verdict == "differ":
                    faults.append((r["query"], codes, said))
            elif said:
                tally["region names that CLDR gives to a country", "differ"] += 1
                faults.append((r["query"], [areas[f["area"]]["main"] for f in fair if "area" in f], said))
    print(half)
    for (what, verdict), n in sorted(tally.items()):
        print(f"  {what}: {verdict} {n}")
    if half == "tuning":
        for f in faults[:60]:
            print("   ", *f)

regions = [a for a in areas.values() if a["kind"] == "region"]
outlines = {}
for line in open(OUT + "overture.jsonl"):
    o = json.loads(line)
    if o["level"] == "region" and len(o["admin1"]) == 1:
        outlines.setdefault(o["admin1"][0], o)
agree = [a for a in regions if a["code"] in outlines and set(map(fold, re.split(r"\s*/\s*|\s+[-–]\s+", outlines[a["code"]]["name"]) + [outlines[a["code"]]["name"]])) & {fold(n) for n in a["names"]}]
print(f"regions: {len(regions)} asked about, {sum(a['code'] in outlines for a in regions)} joined to one outline, Overture's name for it is among ours for {len(agree)}")
inside = sum(b[0] <= a["lat"] <= b[2] and (b[1] <= a["lng"] <= b[3] if b[1] <= b[3] else a["lng"] >= b[1] or a["lng"] <= b[3]) for a in areas.values() if (b := a.get("box")))
print(f"GeoNames' middle lies in Overture's box for {inside} of {sum('box' in a for a in areas.values())} areas")
