"""How many settlements each country has, and how small they get with a plain packer (sorted names, positions to 0.01 degrees, xz)."""
import lzma, re, unicodedata
from collections import defaultdict
from multiprocessing import Pool
EU = set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB NO CH IS UA RS BA AL MK ME MD BY XK".split())
by = defaultdict(list)
for line in open("data/geonames-all/populated.tsv", encoding="utf8"):
    c = line.rstrip("\n").split("\t")
    by[c[8]].append((c[1], c[3], float(c[4]), float(c[5])))
    if c[8] in EU: by["Europe"].append(by[c[8]][-1])
def pack(country):
    rows = sorted(by[country]); han = re.compile(r"[\u0370-\u1fff\u3040-\u9fff\uac00-\ud7af]")
    names = "\n".join(r[0] for r in rows).encode()
    spots = b"".join(int((r[2] + 90) * 100).to_bytes(2, "little") + int((r[3] + 180) * 100).to_bytes(2, "little") for r in rows)
    local = "\n".join(next((n for n in r[1].split(",") if han.search(n)), "") for r in rows).encode()
    x = lambda b: len(lzma.compress(b, preset=6)) / 1e6
    return country, len(rows), x(names), x(b"".join(spots[i::4] for i in range(4))), x(local)
want = ["US", "CA", "CN", "JP", "AU", "NZ", "MX", "BR", "AR", "CO", "PE", "CL", "IN", "ID", "RU", "GB", "DE", "FR", "IT", "ES", "PL", "KR", "TW", "Europe"]
print("country  settlements  names MB  positions MB  local script MB")
with Pool(12) as pool:
    for c, n, a, b, l in sorted(pool.imap_unordered(pack, want), key=lambda r: -r[1]): print(f"{c:8}{n:12,}{a:10.2f}{b:14.2f}{l:17.2f}")
print("countries with fewer than 100,000 settlements:", sum(len(v) < 100000 for k, v in by.items() if k != "Europe"), "of", len(by) - 1)
