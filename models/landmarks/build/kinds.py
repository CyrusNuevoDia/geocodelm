"""Which kinds of thing in Wikidata people look for on a map, listed by page views: python3 models/landmarks/build/kinds.py [show]

Writes datasets/sights/kept.tsv: item, lat, lng, page views, sitelinks, group. Towns and areas are in it too, as "town", "area 1" (a state) and "area 2". The packs have them
from GeoNames, so build.ts only takes the names that the packs don't know, see unknown.ts.
"""
import collections, csv, gzip, re, sys, zipfile

D = "datasets/sights"
lines = lambda name: (l.rstrip("\n").split("\t") for i, l in enumerate(gzip.open(f"{D}/{name}.tsv.gz", "rt", encoding="utf8")) if i)

# The nearest of these above a kind, by "subclass of", is its group. Those in OUT have no place, or are in the packs already.
OUT = {
    "event": "Q1656682 Q1190554 Q180684 Q178561 Q3839081 Q132241 Q15275719",
    "settlement": "Q486972 Q15284 Q56061 Q3957 Q515 Q532",
    "country": "Q6256 Q3624078 Q3024240 Q5107 Q7275",
    "group of people": "Q4830453 Q847017 Q7278 Q215380 Q2659904 Q327333 Q484652 Q4438121 Q176799 Q41710 Q783794 Q891723",
    "work or thing": "Q7725634 Q11446 Q11436 Q5 Q42889 Q11032 Q1616075 Q14350 Q1002697 Q8148 Q34770 Q571 Q40218",
    "wreck": "Q852190",
}
IN = {
    "airport": "Q1248784 Q62447",
    "station": "Q55488 Q928830 Q719456 Q548662 Q44782 Q55490",
    "museum": "Q33506 Q575727 Q207694",
    "worship": "Q16970 Q32815 Q1370598 Q44613 Q24398318",
    "castle": "Q23413 Q16560 Q57821 Q751876",
    "school": "Q189004 Q3914 Q3918 Q38723 Q2385804",
    "hospital": "Q16917",
    "park": "Q22698 Q46169 Q1107656 Q473972 Q194195 Q43501 Q167346",
    "nature": "Q8502 Q23397 Q4022 Q23442 Q34038 Q40080 Q35509 Q39816 Q8514 Q165 Q37901 Q271669 Q15324 Q46831 Q34763 Q205895 Q1322134",
    "building": "Q27686 Q41253 Q11315 Q24354 Q11707 Q82117 Q57831 Q1785071 Q2977 Q41176 Q811979 Q12280 Q174782 Q4989906 Q483110 Q839954 Q570116 Q13226383 Q79007 Q35657 Q253019",
    "street": "Q79007 Q174782 Q7543083 Q54114",
    "statue": "Q179700 Q860861 Q4989906",
    "road": "Q34442 Q728937 Q15141321",
    "area": "Q82794 Q2221906",
    "quarter": "Q123705 Q188509 Q15243209",
}
up = collections.defaultdict(list)
for t, p in lines("parents"):
    up[t].append(p)


root = {q: (g, keep) for keep, groups in ((False, OUT), (True, IN)) for g, qs in groups.items() for q in qs.split()}
root |= {q: ("road", False) for q in IN["road"].split()}
known = {}


def group(t):
    """The group whose root is the fewest steps of "subclass of" away: a castle is a fortress is a building, and only much further up a settlement. A kept one wins a tie."""
    if t not in known:
        seen, level = {t}, [t]
        known[t] = ("other", False)
        while level:
            at = sorted((root[p] for p in level if p in root), key=lambda g: not g[1])
            if at:
                known[t] = at[0]
                break
            level = list(dict.fromkeys(p for q in level for p in up.get(q, ()) if p not in seen))
            seen.update(level)
    return known[t]


if __name__ == "__main__":
    csv.field_size_limit(1 << 30)
    views = {}
    for i, l in enumerate(gzip.open(f"{D}/qrank.csv.gz", "rt")):
        if i:
            q, _, v = l.partition(",")
            views[q] = int(v)
    names = {t: l.rsplit("@", 1)[0].strip('"') for t, l in lines("type-names")}
    types = collections.defaultdict(list)
    for i, t in lines("types"):
        types[i].append(t)
    # GeoNames has classes P and A as settlements and areas, so the packs do too. What it has as anything else is no settlement, whatever Wikidata adds: Lake Victoria.
    known_id = {}
    with zipfile.ZipFile("datasets/geonames-all/allCountries.zip") as z:
        for l in z.open("allCountries.txt"):
            f = l.split(b"\t")
            known_id[f[0].decode()] = f[7].decode() if f[6] in (b"P", b"A") else ""
    in_geonames = {i: known_id[g] for i, g in ((i, g.strip('"')) for i, g in lines("geonames")) if g in known_id}
    gone = {r[0] for r in lines("gone")}
    tally, shown, seen = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter), set()
    with open(f"{D}/kept.tsv", "w") as f:
        for i, c, s in lines("items"):
            m = re.match(r'"?POINT\(([-\d.]+) ([-\d.]+)\)', c)
            if not m or i in seen:
                continue
            seen.add(i)
            groups = [(group(t), t) for t in types.get(i, ())]
            # One kind that is kept is enough, unless another says it is a settlement or a country.
            code = in_geonames.get(i)
            out = code != "" and next((g for g in groups if g[0][0] in ("settlement", "country")), None)
            best = out or next((g for g in groups if g[0][1]), None) or (groups[0] if groups else (("none", False), "-"))
            (name, keep), t = best
            if name != "country" and (code or name == "settlement"):
                name, keep = "area 1" if code == "ADM1" else "area 2" if code == "ADM2" else "town", True
            v = views.get(i, 0)
            tally[keep, name]["items"] += 1
            tally[keep, name]["views"] += v
            shown[keep, name][names.get(t, t)] += v
            if keep:
                f.write(f"{i}\t{float(m[2]):.5f}\t{float(m[1]):.5f}\t{v}\t{s}\t{name}\t{int(i in gone)}\n")
    for k, c in sorted(tally.items(), key=lambda x: -x[1]["views"]):
        print("KEPT" if k[0] else "out ", k[1], dict(c), "|", ", ".join(f"{n} {v // 1000}k" for n, v in shown[k].most_common(14)))
