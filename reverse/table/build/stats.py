import sys, json
sys.path.insert(0, "/Volumes/Code/CyrusNuevoDia/geocodelm/reverse/labels")
import json, numpy as np
from pathlib import Path
I=Path("/Volumes/Code/CyrusNuevoDia/geocodelm/data/reverse/index")
towns=json.loads((I/"towns.json").read_text()); regions=json.loads((I/"regions.json").read_text())
pop={}
for t in towns: pop[t["place"]]=t["population"]
p=np.sort(np.array(list(pop.values()),float))[::-1]; c=np.cumsum(p)/p.sum()
for n in [1000,5000,10000,20000,30000,40000,60000,80000,100000]: print(n, round(c[n],4), p[n])
import random
random.seed(1)
for r in random.sample(regions,25): print(r["country"], r["names"][:5], r["admin1"])
for t in random.sample(towns,15): print(t["country"], t["name"],"|",t["place_name"], t["population"], round(t["km2"]))
b=sum(len(t["place_name"].encode())+1 for t in towns); print("bytes names",b)
print(sum(1 for t in towns if t["place_name"] not in t["names"]))
