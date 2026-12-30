"""Draws Bing searches for the readers: python3 evals/world/draw.py [searches=25000] [batches=10]

Writes datasets/world/read/batch-<n>.tsv (id, market, search). Each market's share is the square root of its internet users. No place list is used.
en-WW is Bing's market for countries without one of their own, so it stands for all of them together.
"""
import collections, hashlib, json, os, sys

args = dict(a.split("=") for a in sys.argv[1:])
total, batches = int(args.get("searches", 25000)), int(args.get("batches", 10))
LEAST = 100  # A market with fewer searches than this can't be sampled.

users = {u["country"]: u["users"] for u in json.load(open("datasets/world/users.json"))}
users["TW"] = 21_700_000  # The World Bank leaves Taiwan out. Roughly 23.4 million people, 93% online.
key = lambda text: hashlib.sha256(f"world:{text}".encode()).hexdigest()
markets, seen = collections.defaultdict(list), set()
for line in open("datasets/world/bing.tsv", encoding="utf8"):
    _, text, tags = line.rstrip("\n").split("\t")[:3]
    text = " ".join(text.split())
    if text.lower() not in seen and 1 < len(text) <= 120:
        seen.add(text.lower())
        markets[tags.split(",")[0].strip()].append(text)
markets = {m: sorted(rows, key=key) for m, rows in markets.items() if len(rows) >= LEAST}

# "XA" is Arabia and "XL" is Latin America without a market of its own.
GROUPS = {"XA": "AE KW QA BH OM JO LB IQ YE LY SD TN DZ MA SY PS", "XL": "VE EC PE BO PY UY CR PA GT HN SV NI DO CU CO"}
own = {m.split("-")[1] for m in markets}
covered = own | {c for g in GROUPS.values() for c in g.split()}
def people(market):
    code = market.split("-")[1]
    if code == "WW":
        return sum(n for c, n in users.items() if c not in covered)
    group = GROUPS.get(code, code).split()
    return sum(users.get(c, 0) for c in group) / sum(m.split("-")[1] == code for m in markets)
weight = {m: people(m) ** 0.5 for m in markets}
left, take, open_ = total, {}, dict(weight)
while open_:  # Small markets give all they have, and the rest is shared again.
    scale = left / sum(open_.values())
    full = [m for m in open_ if len(markets[m]) <= open_[m] * scale]
    if not full:
        take.update({m: round(w * scale) for m, w in open_.items()})
        break
    for m in full:
        take[m] = len(markets[m])
        left -= take[m]
        del open_[m]
rows = sorted(((key(t), m, t) for m, n in take.items() for t in markets[m][:n]))
os.makedirs("datasets/world/read", exist_ok=True)
for b in range(batches):
    with open(f"datasets/world/read/batch-{b}.tsv", "w") as f:
        f.writelines(f"{k[:10]}\t{m}\t{t}\n" for k, m, t in rows[b::batches])
print(len(rows), "searches:", ", ".join(f"{m} {n}" for m, n in sorted(take.items(), key=lambda x: -x[1])))
