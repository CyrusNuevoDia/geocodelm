"""How well could a package for one country do, if it's told the country? Tuning half of the regional searches only.

in the data: some run of the query's words is a name (settlement, area or postcode) lying within reach of the right answer.
With "cap", countries keep only as many settlements as fit in about 1 MB. With "route", the country isn't given: every country's data is asked,
and the one that covers most of the query wins, then the one with the larger place. That's a stand-in for a router.
simple rule: takes the place whose name, with the areas around it that the query also names, covers most of the query. Then the larger one.
"""
import io, json, math, re, sys, unicodedata, zipfile
from collections import defaultdict
from multiprocessing import Pool

HAN = re.compile(r"[\u3040-\u30ff\u3400-\u9fff々]+")
SUFFIX = "市区县縣區省町村都府県州盟旗镇鎮乡鄉"
WAYS = 15

def fold(s):
    s = "".join(c for c in unicodedata.normalize("NFKD", s) if unicodedata.category(c)[0] != "M").lower()
    return " ".join(re.sub(r"[^\w]+|_", " ", s).split())

def runs(query):
    """Every run of words, and every stretch of Han or kana, with the characters it covers."""
    text = fold(query)
    words = [(m.start(), m.end()) for m in re.finditer(r"\S+", text)]
    for i in range(len(words)):
        for j in range(i, min(i + 6, len(words))):
            yield text[words[i][0]:words[j][1]], (words[i][0], words[j][1])
    for m in HAN.finditer(text):
        for i in range(m.start(), m.end()):
            for j in range(i + 2, min(i + 13, m.end()) + 1):
                yield text[i:j], (i, j)

def km(a, b, c, d):
    p = math.pi / 180
    return 12742 * math.asin(math.sqrt(math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2))

def scan(job):
    way, need, kept = job
    found = []
    for path in ("data/geonames-all/allCountries.zip", "data/geonames-postcodes/allCountries.txt"):
        z = zipfile.ZipFile(path) if path.endswith("zip") else None
        raw = z.open(next(n for n in z.namelist() if n.startswith("allCountries"))) if z else open(path, "rb")
        for i, line in enumerate(raw):
            if i % WAYS != way: continue
            c = line.decode("utf8").rstrip("\n").split("\t")
            if z:
                if c[6] not in ("P", "A") or c[8] not in need: continue
                names, country, spot = {c[1], c[2], *c[3].split(",")}, c[8], (float(c[4]), float(c[5]))
                kind, codes, size = c[6], tuple(c[10:14]), int(c[14] or 0)
                if c[6] == "A" and not c[7].startswith("ADM"): continue
                if c[6] == "P" and c[8] in kept and int(c[0]) not in kept[c[8]]: continue
                depth = int(c[7][3]) if c[6] == "A" and c[7][3:4].isdigit() else 0
            else:
                country = c[0]
                if country not in need or not c[9]: continue
                names, spot, kind, codes, size, depth = {c[1], c[2], c[3], c[4], c[5], c[6], c[7]}, (float(c[9]), float(c[10])), "Z", (), 0, 0
            for n in names:
                key = fold(n)
                for k in {key, key[:-1] if len(key) > 2 and key[-1] in SUFFIX else key}:
                    if k and k in need[country]: found.append((country, k, spot, kind, codes, size, depth))
    return found

def best(row, index, country=None, found=None):
    here = found if found is not None else [(span, e) for k, span in set(runs(row["query"])) for e in index.get((row["country"], k), ())]
    if any(km(*e[0], row["lat"], row["lng"]) <= row["km"] for _, e in here): reach = True
    elif found is None: return False, False
    else: reach = False
    areas = [(s, e) for s, e in here if e[1] == "A" and e[4]]
    # One entry a span for postcode rows: their middle, since a state's code is on thousands of them.
    top = None
    for span, e in sorted(here, key=lambda x: -(x[0][1] - x[0][0]))[:4000]:
        cover = set(range(*span))
        for s2, a in areas:
            if s2 != span and a[2][:a[4]] == e[2][:a[4]] and e[2]: cover |= set(range(*s2))
        for s2, z in here[:3000]:
            if s2 != span and not cover >= set(range(*s2)) and z[1] != "A" and abs(z[0][0] - e[0][0]) < 0.3 and km(*z[0], *e[0]) < 25: cover |= set(range(*s2))
        worth = (len(cover), e[4] if e[1] == "A" else 9, e[3])
        if top is None or worth > top[0]: top = (worth, e)
    right = km(*top[1][0], row["lat"], row["lng"]) <= row["km"]
    return (reach, right) if found is None else (top[0], right)

def routed(row, index):
    """Is the right country first, is it among the first three, and is the place right when the first country's data answers?"""
    by = defaultdict(list)
    for k, span in set(runs(row["query"])):
        for country in COUNTRIES:
            for e in index.get((country, k), ()): by[country].append((span, e))
        for country in NAMED.get(k, ()): by[country].append((span, None))
    scores = []
    for country, here in by.items():
        named = {i for span, e in here if e is None for i in range(*span)}
        places = [(s, e) for s, e in here if e]
        if not places: continue
        (cover, depth, size), right = best(row, index, country, places)
        scores.append((cover + len(named), size, country, right))
    scores.sort(reverse=True)
    first = [s[2] for s in scores[:3]]
    return first[:1] == [row["country"]], row["country"] in first, bool(scores) and scores[0][3] and first[0] == row["country"]

def answer(part):
    return [(r["group"], r["kind"], *(routed if ROUTE else best)(r, INDEX)) for r in part]

if __name__ == "__main__":
    rows = json.load(open(sys.argv[1]))
    ROUTE, CAP = "route" in sys.argv, "cap" in sys.argv
    need, kept = defaultdict(set), {}
    info = [l.rstrip("\n").split("\t") for l in open("data/geonames/countryInfo.txt", encoding="utf8") if l[0] != "#"]
    COUNTRIES, NAMED = [c[0] for c in info], defaultdict(list)
    for c in info:
        for n in (c[4], c[1]): NAMED[fold(n)].append(c[0])
    for n, c in (("usa", "US"), ("uk", "GB"), ("england", "GB"), ("scotland", "GB"), ("中国", "CN"), ("日本", "JP"), ("brasil", "BR"), ("mexico", "MX"), ("españa", "ES"), ("deutschland", "DE"), ("italia", "IT")): NAMED[fold(n)].append(c)
    everything = {k for r in rows for k, _ in runs(r["query"])}
    for r in rows: need[r["country"]].update(k for k, _ in runs(r["query"]))
    if ROUTE: need = {c: everything for c in COUNTRIES}
    if CAP:
        big = defaultdict(list)
        for l in open("data/geonames-all/populated.tsv", encoding="utf8"):
            c = l.rstrip("\n").split("\t")
            if c[8] in ("CN", "IN", "MX", "ID", "RU", "US"): big[c[8]].append((int(c[14] or 0) if c[14].isdigit() else 0, c[7].startswith("PPLA"), c[3].count(","), int(c[0])))
        LIMIT = {"CN": 200000, "IN": 200000, "MX": 200000, "ID": 200000, "RU": 150000, "US": 180000}
        kept = {k: {r[3] for r in sorted(v, reverse=True)[:LIMIT[k]]} for k, v in big.items()}
    INDEX = defaultdict(list)
    with Pool(WAYS) as pool:
        for part in pool.imap_unordered(scan, [(w, dict(need), kept) for w in range(WAYS)]):
            for country, k, *e in part: INDEX[country, k].append(tuple(e))
    with Pool(WAYS) as pool: out = [x for part in pool.imap_unordered(answer, [rows[i::60] for i in range(60)]) for x in part]
    heads = ("country 1st", "in first 3", "place right") if ROUTE else ("in the data", "simple rule")
    print(f"{'':52}searches" + "".join(f"{h:>13}" for h in heads))
    for group in dict.fromkeys(r["group"] for r in rows):
        kinds = defaultdict(list)
        for g, k, *x in out:
            if g == group: kinds[k].append(x)
        means = [100 * sum(sum(x[i] for x in v) / len(v) for v in kinds.values()) / len(kinds) for i in range(len(heads))]
        print(f"{group.upper() + ', mean over kinds':52}{sum(map(len, kinds.values())):8}" + "".join(f"{m:13.1f}" for m in means))
        for k, v in kinds.items(): print(f"  {k[:48]:50}{len(v):8}" + "".join(f"{100 * sum(x[i] for x in v) / len(v):13.1f}" for i in range(len(heads))))
