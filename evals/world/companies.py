"""Fetches addresses that companies typed into the Global LEI register (gleif.org, CC0): python3 evals/world/companies.py

Writes datasets/world/companies.jsonl: up to 400 records a country, for every country and territory. Company names are left out.
"""
import collections, concurrent.futures, json, time, urllib.parse, urllib.request

codes = [l.split("\t")[0] for l in open("datasets/geonames/countryInfo.txt") if l[0] != "#"]


def get(query):
    url = "https://api.gleif.org/api/v1/lei-records?" + urllib.parse.urlencode(query)
    for wait in (3, 10, 30, 60, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "geocoder-benchmark/1.0"}), timeout=60) as r:
                raw = r.read()
            time.sleep(1.1)  # They ask for 60 requests a minute at most.
            return raw
        except OSError:
            if not wait:
                raise
            time.sleep(wait)


size, count, seen = 0, collections.Counter(), set()
with open("datasets/world/companies.jsonl", "w") as f:
    for code in codes:
        for page in (1, 2):
            raw = get({"filter[entity.legalAddress.country]": code, "page[size]": 200, "page[number]": page})
            size += len(raw)
            body = json.loads(raw)
            for r in body["data"]:
                e = r["attributes"]["entity"]
                for a in [e["legalAddress"], *(e.get("otherAddresses") or [])]:
                    if not a or a.get("country") != code or not a.get("city"):
                        continue
                    row = {k: a.get(k) for k in ("language", "addressLines", "city", "region", "country", "postalCode")}
                    text = json.dumps(row, ensure_ascii=False, sort_keys=True)
                    if text not in seen:
                        seen.add(text)
                        count[code] += 1
                        f.write(text + "\n")
            if page >= body["meta"]["pagination"]["lastPage"]:
                break
print(size, "bytes,", len(seen), "addresses; under 30:", {c: count[c] for c in codes if count[c] < 30})
