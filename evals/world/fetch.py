"""Fetches what the world test is made from into datasets/world: python3 evals/world/fetch.py <bing|sites|more|landmarks|users>

more:   the countries that `sites` had too few lines for.
bing:  MS MARCO Web Search queries_train.tsv, 678 MB. Non-commercial research only: for scoring, never for training, and never in git.
sites: location lines of ClinicalTrials.gov, by country. 415 MB, because the limit is only checked between groups.
landmarks: GeoQueryCA, 1.3 MB, CC BY 4.0. For tuning only.
users: internet users per country, from the World Bank.
"""
import concurrent.futures, csv, io, json, os, sys, time, urllib.parse, urllib.request

OUT = "datasets/world"
MOST_BYTES = 300_000_000
os.makedirs(OUT, exist_ok=True)


def get(url):
    for wait in (2, 5, 15, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "geocoder-benchmark/1.0"}), timeout=60) as r:
                return r.read()
        except OSError:
            if not wait:
                raise
            time.sleep(wait)


def bing():
    url = "https://msmarco-gkbqakfehxgtezgg.b01.azurefd.net/msmarcowebsearch/100M_queries/queries_train.tsv"
    urllib.request.urlretrieve(url, f"{OUT}/bing.tsv.part")
    os.replace(f"{OUT}/bing.tsv.part", f"{OUT}/bing.tsv")
    print("bing bytes", os.path.getsize(f"{OUT}/bing.tsv"))


def sites():
    api = "https://clinicaltrials.gov/api/v2/"
    names = [v["value"] for v in json.loads(get(api + "stats/field/values?fields=LocationCountry"))[0]["topValues"]]
    # topValues stops at a few names, so the rest come from the World Bank's list.
    names = list(dict.fromkeys(names + [c["name"] for c in json.load(open(f"{OUT}/users.json"))]))
    fields = "LocationFacility,LocationCity,LocationState,LocationZip,LocationCountry,LocationGeoPoint"
    total, rows = 0, set()

    def country(name):
        got, token, out = 0, "", []
        for _ in range(3):
            q = {"pageSize": 300, "fields": fields, "query.locn": f'AREA[LocationCountry]"{name}"'}
            if token:
                q["pageToken"] = token
            raw = get(api + "studies?" + urllib.parse.urlencode(q))
            got += len(raw)
            body = json.loads(raw)
            for s in body["studies"]:
                for l in s.get("protocolSection", {}).get("contactsLocationsModule", {}).get("locations", []):
                    if l.get("geoPoint") and l.get("country") == name:
                        out.append(json.dumps(l, ensure_ascii=False, sort_keys=True))
            token = body.get("nextPageToken")
            if not token:
                break
        return got, out

    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for i in range(0, len(names), 12):
            for f in [pool.submit(country, n) for n in names[i : i + 12]]:
                try:
                    got, out = f.result()
                except OSError as e:
                    print("skipped", e)
                    continue
                total += got
                rows.update(out)
            if total > MOST_BYTES * 0.9:
                print("stopped at the size limit")
                break
    with open(f"{OUT}/sites.jsonl", "w") as f:
        f.write("\n".join(sorted(rows)) + "\n")
    print("sites fetched", total, "bytes,", len(rows), "different lines")


# Where the registry's name isn't the World Bank's.
NAMES = {"TR": "Turkey (Türkiye)", "IR": "Iran", "VN": "Vietnam", "EG": "Egypt", "RU": "Russia", "KR": "South Korea", "CD": "Democratic Republic of the Congo", "CG": "Republic of the Congo",
         "VE": "Venezuela", "MM": "Myanmar", "SY": "Syria", "YE": "Yemen", "CI": "Côte d'Ivoire", "LA": "Laos", "KG": "Kyrgyzstan", "GM": "The Gambia", "SK": "Slovakia", "HK": "Hong Kong", "MO": "Macau",
         "PS": "Palestinian Territories", "PR": "Puerto Rico", "SO": "Somalia", "KP": "North Korea", "TW": "Taiwan", "BN": "Brunei", "CZ": "Czechia", "MK": "North Macedonia", "BS": "The Bahamas",
         "MM": "Burma", "CI": "Côte d’Ivoire", "LC": "Saint Lucia", "VC": "Saint Vincent and the Grenadines"}
ENOUGH = 400


def more():
    have = {}
    for line in open(f"{OUT}/sites.jsonl"):
        name = json.loads(line)["country"]
        have[name] = have.get(name, 0) + 1
    names = {u["country"]: u["name"] for u in json.load(open(f"{OUT}/users.json"))} | NAMES
    fields = "LocationFacility,LocationCity,LocationState,LocationZip,LocationCountry,LocationGeoPoint"

    def country(name):
        out, size, token = set(), 0, ""
        for _ in range(8):
            q = {"pageSize": 200, "fields": fields, "query.locn": f'AREA[LocationCountry]"{name}" AND NOT AREA[LocationCountry]"United States"'}
            if token:
                q["pageToken"] = token
            raw = get(api + urllib.parse.urlencode(q))
            size += len(raw)
            body = json.loads(raw)
            for s in body["studies"]:
                for l in s.get("protocolSection", {}).get("contactsLocationsModule", {}).get("locations", []):
                    if l.get("geoPoint") and l.get("country") == name:
                        out.add(json.dumps(l, ensure_ascii=False, sort_keys=True))
            token = body.get("nextPageToken")
            if not token or len(out) >= ENOUGH * 3:
                break
        return name, size, out

    api = "https://clinicaltrials.gov/api/v2/studies?"
    rows, total, none = set(), 0, []
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        for name, size, out in pool.map(country, [n for n in names.values() if have.get(n, 0) < ENOUGH]):
            total += size
            rows |= out
            if not out:
                none.append(name)
    with open(f"{OUT}/sites-more.jsonl", "w") as f:
        f.write("\n".join(sorted(rows)) + "\n")
    print("more fetched", total, "bytes,", len(rows), "lines; nothing for", none)


def landmarks():
    raw = get("https://raw.githubusercontent.com/Geotagging-Research/GeoQueryCA/main/GEOQUERYCA_DATASET_v1.1.csv")
    seen = {}
    for r in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        seen.setdefault((r["Landmark"], r["Country"]), {"name": r["Landmark"], "city": r["City"], "country": r["Country"], "kind": r["Category"], "lat": float(r["Latitude"]), "lng": float(r["Longitude"])})
    with open(f"{OUT}/landmarks.jsonl", "w") as f:
        f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in seen.values())
    print(len(raw), "bytes,", len(seen), "landmarks")


def users():
    def values(what):
        rows = json.loads(get(f"https://api.worldbank.org/v2/country/all/indicator/{what}?format=json&mrnev=1&per_page=400"))[1]
        return {r["country"]["id"]: (r["country"]["value"], r["value"]) for r in rows}

    real = {c["iso2Code"] for c in json.loads(get("https://api.worldbank.org/v2/country?format=json&per_page=400"))[1] if c["region"]["value"] != "Aggregates"}
    share, people = values("IT.NET.USER.ZS"), values("SP.POP.TOTL")
    out = [{"country": c, "name": people[c][0], "users": round(people[c][1] * share[c][1] / 100)} for c in real if c in share and c in people]
    out.sort(key=lambda r: -r["users"])
    json.dump(out, open(f"{OUT}/users.json", "w"), indent=0)
    print(len(out), "countries,", sum(r["users"] for r in out) / 1e9, "billion users;", [(r["country"], round(r["users"] / 1e6)) for r in out[:12]])


{"bing": bing, "sites": sites, "more": more, "landmarks": landmarks, "users": users}[sys.argv[1]]()
