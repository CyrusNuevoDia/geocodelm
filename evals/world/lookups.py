"""Places that people look up, drawn from Wikidata by page views (QRank), towns and sights alike: python3 evals/world/lookups.py

datasets/world/lookups-{tuning,held}.jsonl, 12,000 each: a name in one of the languages people use online, and where it is. Halved by item, so a place in two languages stays on one side.
The names are Wikidata's own, which models/landmarks is built from too, so this says whether the right one of all places called so is chosen, and flatters how many are known. voyage.py has names from elsewhere.
lookups-none-tuning.jsonl has 3,000 names that people look up just as much and that are no place, only for tuning: clubs, broadcasters, ships, languages.
"""
import collections, csv, gzip, hashlib, json, math, random, re, sys
sys.path.insert(0, "models/landmarks/build")
from kinds import D, group, lines

# Rough shares of internet users by language. Wikidata's label has to exist, and a name in the place's own language isn't favoured.
SPEAK = dict(en=30, zh=17, es=8, ar=5, hi=4, pt=4, id=4, ja=3, ru=3, fr=3.5, de=2.5, ko=2, tr=2, vi=2, it=1.5, fa=1.5, pl=1, th=1, bn=1.5, ur=1, uk=0.7, nl=0.7, ro=0.5, el=0.4, cs=0.4, sv=0.5, hu=0.3, he=0.3, ta=0.7, te=0.6, mr=0.6, ms=0.5, sw=0.3)
MOST = 400_000
draw = random.Random(7)
views = {}
for i, l in enumerate(gzip.open(f"{D}/qrank.csv.gz", "rt")):
    if i:
        q, _, v = l.partition(",")
        views[q] = int(v)
types = collections.defaultdict(list)
for i, t in lines("types"):
    types[i].append(t)
kept = {(f := l.split("\t"))[0]: f[5] for l in open(f"{D}/kept.tsv")}
placed = {(f := l.rstrip("\n").split("\t"))[0]: f[5] for l in open(f"{D}/placed.tsv")}
state = {(f := l.rstrip("\n").split("\t"))[0]: f[1].strip('"') for l in gzip.open(f"{D}/countries.tsv.gz", "rt")}
found = {}
for i, c, _ in lines("items"):
    m = re.match(r'"?POINT\(([-\d.]+) ([-\d.]+)\)', c)
    if m and i not in found and views.get(i, 0) >= 500:
        found[i] = (float(m[2]), float(m[1]))
places, lost = {}, []
for i, (lat, lng) in found.items():
    names = {group(t) for t in types.get(i, ())}
    kinds = {n for n, _ in names}
    if i in kept:
        places[i] = "town" if kept[i] == "town" else "area" if kept[i].startswith("area ") else "sight"
    elif "country" in kinds:
        continue
    elif kinds & {"event", "group of people", "work or thing", "wreck", "road"}:
        lost.append((views[i], i, "/".join(sorted(kinds))))
    else:
        places[i] = "area"  # In GeoNames as a town or area, or of no kind that kinds.py knows.
        lost.append((views[i], i, "/".join(sorted(kinds))))
top = sorted(places, key=lambda i: -views[i])[:MOST]
# Drawn without putting back, each as likely as its views. The square root of them would say more about rare places and less about what people do.
chosen = sorted(top, key=lambda i: math.log(max(1e-12, draw.random())) / views[i], reverse=True)[:30000]
label = collections.defaultdict(dict)
nowhere = [i for _, i, why in lost if set(why.split("/")) <= {"group of people", "work or thing"}]
nowhere = sorted(nowhere, key=lambda i: math.log(max(1e-12, draw.random())) / views[i], reverse=True)[:3000]
wanted = set(chosen) | set(nowhere)
for lang in SPEAK:
    try:
        for l in gzip.open(f"{D}/names/{lang}.tsv.gz", "rt", encoding="utf8"):
            i, _, name = l.rstrip("\n").partition("\t")
            if i in wanted:
                label[i][lang] = re.sub(r" \([^)]*\)$", "", name.rsplit("@", 1)[0].strip('"'))
    except FileNotFoundError:
        print("no names in", lang)
rows = {"tuning": [], "held": []}
for i in chosen:
    langs = [l for l in SPEAK if l in label[i]]
    if not langs:
        continue
    lang = draw.choices(langs, [SPEAK[l] for l in langs])[0]
    kinds = {group(t)[0] for t in types.get(i, ())}
    lat, lng = found[i]
    # A river or a state has no one point.
    km = 25 if places[i] == "town" or "quarter" in kinds else 50 if kept.get(i) == "area 2" else 150 if places[i] == "area" or "area" in kinds else 100 if "nature" in kinds else 25
    half = "held" if int(hashlib.sha256(i.encode()).hexdigest()[:8], 16) & 1 else "tuning"
    if len(rows[half]) < 12000:
        rows[half].append(dict(query=label[i][lang], lang=lang, kind=places[i], set="lookups", country=placed.get(i) or state.get(i) or "", lat=lat, lng=lng, km=km, views=views[i], item=i))
for half, r in rows.items():
    with open(f"datasets/world/lookups-{half}.jsonl", "w") as f:
        f.writelines(json.dumps(x, ensure_ascii=False) + "\n" for x in r)
    print(half, len(r), collections.Counter(x["kind"] for x in r), "for example", [x["query"] for x in r[5000:5012]] if half == "tuning" else "")
with open("datasets/world/lookups-none-tuning.jsonl", "w") as f:
    for i in nowhere:
        if langs := [l for l in SPEAK if l in label[i]]:
            lang = draw.choices(langs, [SPEAK[l] for l in langs])[0]
            f.write(json.dumps(dict(query=label[i][lang], lang=lang, set="no place", item=i), ensure_ascii=False) + "\n")
