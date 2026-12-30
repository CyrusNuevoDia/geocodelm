"""Sights that travellers wrote down, from the Wikivoyage dumps (CC BY-SA, for testing only, never in shipped files): python3 -I evals/world/voyage.py fetch|build|split

build writes every listing with a name and a position to datasets/world/voyage-all.jsonl.
split writes sights-tuning.jsonl and sights-held.jsonl, halved by map square so that one sight in two languages stays on one side.
"""
import bz2, collections, concurrent.futures, hashlib, html, json, math, os, re, sys, urllib.request

OUT = "datasets/world/voyage"
LANGUAGES = "en de fr it es ru pl pt nl sv ja zh he fa hi uk vi ro el fi bn tr cs eo".split()
NAMES = "name nome nom nombre naam nazwa namn nimi название назва שם نام नाम নাম όνομα tên nume ad jméno nomo 名前 名称".split()
LAT = "lat latitude latitud latitudine широта רוחב عرض".split()
LNG = "long lon lng longitude longitud longitudine долгота довгота אורך طول".split()


def fetch(w):
    path = f"{OUT}/{w}.xml.bz2"
    if not os.path.exists(path):
        url = f"https://dumps.wikimedia.org/{w}wikivoyage/latest/{w}wikivoyage-latest-pages-articles.xml.bz2"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "geocoder-benchmark/1.0"}), timeout=600) as r, open(path + ".part", "wb") as f:
            while part := r.read(1 << 20):
                f.write(part)
        os.replace(path + ".part", path)
    return w, os.path.getsize(path)


def templates(text):
    """Innermost first is enough: listings hold small templates such as phone numbers, which are blanked."""
    for _ in range(4):
        inner = re.compile(r"\{\{([^{}]*)\}\}")
        for m in inner.finditer(text):
            yield m.group(1)
        text = inner.sub(" ", text)


def clean(s):
    s = html.unescape(re.sub(r"<!--.*?-->|<ref.*?(/>|</ref>)|<[^>]+>", "", s, flags=re.S))
    s = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"\[https?:\S+ ?([^\]]*)\]", r"\1", s)
    return re.sub(r"\s+", " ", s.replace("'''", "").replace("''", "")).strip(" ,.;:")


def number(s):
    try:
        return float(s.strip().replace(",", "."))
    except (ValueError, AttributeError):
        return None


def listings(w):
    out = []
    text = bz2.open(f"{OUT}/{w}.xml.bz2", "rt", encoding="utf8").read()
    for page in re.finditer(r"<page>(.*?)</page>", text, re.S):
        page = page.group(1)
        if "<ns>0</ns>" not in page:
            continue
        title = html.unescape(re.search(r"<title>(.*?)</title>", page).group(1))
        body = re.search(r"<text[^>]*>(.*?)</text>", page, re.S)
        if not body:
            continue
        for t in templates(html.unescape(body.group(1))):
            # The bar inside a link, [[page|text]], doesn't start a new field.
            head, *parts = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", t).split("|")
            f = {k.strip().lower(): v for k, _, v in (p.partition("=") for p in parts) if v.strip()}
            pick = lambda keys: next((f[k] for k in keys if k in f), None)
            name, lat, lng = pick(NAMES), number(pick(LAT)), number(pick(LNG))
            if name and lat and lng and clean(name):
                q = re.search(r"Q\d+", f.get("wikidata", ""))
                out.append({"name": clean(name), "page": title, "lang": w, "template": head.strip().lower()[:30], "type": clean(f.get("type", ""))[:30].lower(), "lat": lat, "lng": lng, "wikidata": q and q.group()})
    return out


SEE = r"see|do|voir|faire|ver|hacer|zobacz|veja|faça|att se|מוקדי|מוקדי עניין|פעילויות|דיدن|দেখুন|xem|de vizitat|de văzut|natural monument"
SEE_TYPES = r"see|do|museum|church|building|beach|park|castle|temple|shinto_shrine|pavilion|mountain|lake|zoo|theater|theatre|monument|palace|garden|bridge|tower|cathedral|mosque|synagogue|monastery|archaeological site|ruin|waterfall|cave|island|stadium|square|memorial|lighthouse|amusement park|viewpoint|nature|sanctuary|voir|faire"
GO = r"go|aller|prosvasi"
GO_TYPES = r"go|train|airport|station|rail|ferry|port|aller"


def kind(r):
    t, sub = r["template"], r["type"]
    if t.startswith("monument"):
        return None  # Lists of protected houses in Russia, mostly nameless.
    if re.fullmatch(SEE, t) or re.fullmatch(SEE_TYPES, sub):
        return "sight"
    return "station" if re.fullmatch(GO, t) or re.fullmatch(GO_TYPES, sub) else None


def split():
    order = lambda *of: int(hashlib.sha256("|".join(map(str, of)).encode()).hexdigest()[:12], 16)
    towns = collections.defaultdict(list)
    for l in open("datasets/geonames/cities500.txt"):
        f = l.split("\t")
        towns[int(float(f[4]) // 1), int(float(f[5]) // 1)].append((float(f[4]), float(f[5]), f[8]))

    def country(lat, lng):
        near = [(math.hypot(a - lat, (b - lng) * math.cos(math.radians(lat))), c) for y in (-1, 0, 1) for x in (-1, 0, 1) for a, b, c in towns.get((int(lat // 1) + y, int(lng // 1) + x), ())]
        return min(near)[1] if near else None

    # The same sight in several languages: linked to one Wikidata item, or standing within about 100 m.
    groups = collections.defaultdict(list)
    for l in open("datasets/world/voyage-all.jsonl"):
        r = json.loads(l)
        r["kind"] = kind(r)
        letters = sum(c.isalpha() for c in r["name"])
        if r["kind"] and letters >= 3 and len(r["name"]) <= 70 and abs(r["lat"]) <= 90 and abs(r["lng"]) <= 180:
            groups[round(r["lat"], 3), round(r["lng"], 3)].append(r)
    linked = collections.defaultdict(list)
    for place, rows in groups.items():
        ids = collections.Counter(r["wikidata"] for r in rows if r["wikidata"])
        linked[ids.most_common(1)[0][0] if ids else place].extend(rows)
    out, tally = {"tuning": [], "held": []}, collections.Counter()
    for key, rows in linked.items():
        first = min(rows, key=lambda r: order("row", r["lang"], r["name"], r["page"]))
        lat, lng = first["lat"], first["lng"]
        if any(abs(r["lat"] - lat) > 0.2 or abs(r["lng"] - lng) > 0.3 for r in rows):
            tally["positions differ"] += 1
            continue
        code = country(lat, lng)
        if not code:
            tally["no town near"] += 1
            continue
        languages = len({r["lang"] for r in rows})
        half = "held" if order("half", lat // 0.5, lng // 0.5) % 2 else "tuning"
        fame = "in 5 languages or more" if languages >= 5 else "in 3 or 4" if languages >= 3 else "in 1 or 2"
        row = {"kind": first["kind"], "country": code, "lat": lat, "lng": lng, "km": 25, "source": f"{first['kind']}, {fame}", "doubt": None, "lang": first["lang"], "order": order("draw", key), "name": first["name"], "page": first["page"]}
        out[half].append(row)
    for half, rows in out.items():
        rows.sort(key=lambda r: r["order"])
        # Famous ones by name alone. Any of them with the page's town, to see whether the answer is the sight and not just its town.
        alone = [r for r in rows if "in 1 or 2" not in r["source"]]
        town = [r for r in rows if "/" not in r["page"] and r["page"].lower() not in r["name"].lower()]
        few = [r for r in town if "in 1 or 2" in r["source"]][:3000]
        town = [r for r in town if "in 1 or 2" not in r["source"]][:3000] + few
        for name, part, text, km in (("sights", alone[:6000], lambda r: r["name"], 25), ("sights-town", town, lambda r: f"{r['name']}, {r['page']}", 2)):
            with open(f"datasets/world/{name}-{half}.jsonl", "w") as f:
                f.writelines(json.dumps({**{k: v for k, v in r.items() if k not in ("order", "page", "name")}, "query": text(r), "km": km}, ensure_ascii=False) + "\n" for r in part)
            print(name, half, len(part), "of", len(rows), collections.Counter(r["source"] for r in part), "countries", len({r["country"] for r in part}), collections.Counter(r["lang"] for r in part).most_common(12))
        if half == "tuning":
            print("\n".join(f"{r['lang']} {r['country']} {r['source']}: {r['name']} | {r['page']}" for r in alone[:25] + few[:25]))
    print(tally)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    if sys.argv[1] == "fetch":
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            print(*pool.map(fetch, LANGUAGES))
    elif sys.argv[1] == "split":
        split()
    else:
        with concurrent.futures.ProcessPoolExecutor() as pool:
            rows = [r for part in pool.map(listings, LANGUAGES) for r in part]
        with open("datasets/world/voyage-all.jsonl", "w") as f:
            f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
        print(len(rows), "listings", collections.Counter(r["lang"] for r in rows).most_common())
        for w in LANGUAGES:
            print(w, collections.Counter(r["template"] + "/" + r["type"] for r in rows if r["lang"] == w).most_common(22))
