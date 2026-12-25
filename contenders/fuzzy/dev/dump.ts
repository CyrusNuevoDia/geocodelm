import {readFileSync,writeFileSync} from "node:fs"
globalThis.TUNE=JSON.parse(process.env.TUNE??"{}");if(TUNE.em)Object.assign(TUNE,JSON.parse(readFileSync(new URL(TUNE.em,import.meta.url),"utf8")))
const {open}=await import("../src/index.ts")
const file=process.argv[2]==="dev"?"../../../data/bench/dev.jsonl":"samples.jsonl"
const rows=readFileSync(new URL(file,import.meta.url),"utf8").trimEnd().split("\n").map(l=>JSON.parse(l)).filter(r=>r.kind!=="reverse"&&(r.sample!=="uniform")&&!["exact","hinted"].includes(r.kind))
const g=open(new URL("../dist/places.bin",import.meta.url))
const km=(a,b)=>{const r=Math.PI/180;return 12742*Math.asin(Math.sqrt(Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2))}
const out=[]
for(const r of rows){const h=g.forward(r.query);const gs=g.guess(r.query).sort((a,b)=>b.score-a.score);const b=gs[0];if(!b)continue;const p=g.place(b.place);const rival=gs.find(x=>km(g.place(x.place),p)>25);const same=new Set(gs.filter(x=>km(g.place(x.place),p)<=25).map(x=>x.via)).size
 out.push({kind:r.kind,q:r.query,exact:h.confidence>=.9,ok:r.lat!==undefined&&km(r,h)<=25,score:b.score,via:b.via,chance:b.chance,cost:b.cost,prior:b.prior,len:r.query.length,letters:r.query.replace(/[^\p{L}]/gu,"").length,margin:b.score-(rival?.score??b.score-20),same,words:r.query.trim().split(/\s+/).length})}
writeFileSync(new URL((process.argv[2]??"train")+".dump.json",import.meta.url),JSON.stringify(out))
