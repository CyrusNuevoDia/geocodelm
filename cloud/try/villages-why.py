import re
want = "白川村 馬籠 大原 宏村 西江 周庄 九份 Οία Μονεμβασιά Αράχωβα Ясная_Поляна Кижи Диканька Пирогово 양동마을 Tepoztlán Coober_Pedy Hallstatt".replace("_", "~").split()
want = [w.replace("~", " ") for w in want]
import collections
all_, big, kept = collections.defaultdict(list), set(), collections.defaultdict(list)
for l in open("data/geonames/cities500.txt", encoding="utf8"): big.add(l.split("\t", 1)[0])
S = set(want)
for l in open("data/geonames-all/populated.tsv", encoding="utf8"):
    c = l.split("\t")
    for w in S & ({c[1], c[2]} | set(c[3].split(","))): all_[w].append((c[8], c[0] in big, c[14]))
for i, l in enumerate(open("data/villages/release-local.tsv", encoding="utf8")):
    if i < 2: print("list row:", l.rstrip()[:160])
    c = l.rstrip("\n").split("\t")
    for w in S & set(c): kept[w].append(i)
for w in want: print(w, "| in GeoNames", len(all_[w]), all_[w][:4], "| rows in the village list", kept[w][:3])
