"""What GeoNames holds for our countries. Writes datasets/packs/asia/{rows,posts}.tsv, which everything else reads."""
import io, os, re, zipfile
from collections import Counter, defaultdict
OUT = "datasets/packs/asia"
os.makedirs(OUT, exist_ok=True)
OURS = {"CN", "JP", "TW", "HK", "MO", "KR"}
HAN = re.compile(r"[\u3400-\u9fff々]"); KANA = re.compile(r"^[\u3040-\u30ffー]+$"); HANGUL = re.compile(r"[\uac00-\ud7a3]")
z = zipfile.ZipFile("datasets/geonames-all/allCountries.zip")
count, own, samples = Counter(), Counter(), defaultdict(list)
with open(f"{OUT}/rows.tsv", "w", encoding="utf8") as out:
    for line in io.TextIOWrapper(z.open("allCountries.txt"), encoding="utf8"):
        c = line.rstrip("\n").split("\t")
        if c[8] not in OURS: continue
        kind = c[7] if c[6] == "A" or c[7].startswith("PPLA") else c[6] + (":" + c[7] if c[6] == "P" else "")
        key = (c[8], kind)
        count[key] += 1
        if c[6] not in "AP" and not (c[8] in ("HK", "MO") and c[6] in "TLSH"): continue
        alt = c[3].split(",")
        if any(HAN.search(n) for n in alt): own[key + ("han",)] += 1
        if any(KANA.match(n) for n in alt): own[key + ("kana",)] += 1
        if any(HANGUL.search(n) for n in alt): own[key + ("hangul",)] += 1
        if int(c[14] or 0): own[key + ("people",)] += 1
        if len(samples[key]) < 3: samples[key].append("|".join([c[0], c[1], c[2], c[3][:200], *c[10:14], c[14]]))
        if c[6] in "AP" or c[8] in ("HK", "MO"): out.write(line)
for key, n in sorted(count.items()):
    if key[1][:1] in ("A", "P"): print(*key, n, *(f"{w} {own[key + (w,)]}" for w in ("han", "kana", "hangul", "people")), sep="\t")
for key in sorted(samples):
    if key[1] in ("ADM1", "ADM2", "ADM3", "ADM4", "PPLA3", "PPLA4", "P:PPL"): print(*key, *samples[key], sep="\n   ")
seen = defaultdict(list)
with open(f"{OUT}/posts.tsv", "w", encoding="utf8") as out:
    for line in open("datasets/geonames-postcodes/allCountries.txt", encoding="utf8"):
        if line[:2] in OURS:
            out.write(line); seen[line[:2]].append(line.rstrip("\n"))
import random
random.seed(1)
for c, rows in seen.items(): print(c, len(rows), *rows[:2], sep="\n   ")
