import zipfile,json,collections,sys,math
sys.path.insert(0,"bench/world")
from gazetteer import fold
rows=[json.loads(l) for l in open("data/world/landmarks.jsonl")]
want=collections.defaultdict(list)
for r in rows: want[fold(r["name"])].append(r)
hit=collections.defaultdict(int); cls=collections.Counter(); hist=collections.Counter(); chars=collections.Counter()
z=zipfile.ZipFile("data/geonames-all/allCountries.zip")
for line in z.open("allCountries.txt"):
    f=line.decode().split("\t")
    if f[6] in "PA" : continue
    n=len(f[3].split(",")) if f[3] else 0
    b=min(n,30); hist[b]+=1
    for name in {fold(x) for x in (f[1],f[2],*f[3].split(","))}:
        for r in want.get(name,()):
            if abs(float(f[4])-r["lat"])<.25 and abs(float(f[5])-r["lng"])<.35: hit[id(r)]=max(hit[id(r)],n+1); cls[f[6]+"."+f[7]]+=1
tot=0
c=[sum(v for k,v in hist.items() if k>=t) for t in range(31)]
for t in (0,1,2,3,4,5,8,12,20): print("features with",t,"other names or more:",c[t],"| landmarks covered:",sum(v>t for v in hit.values()),"of",len(rows))
print(cls.most_common(30))
