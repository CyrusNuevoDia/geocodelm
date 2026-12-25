// node dev/miss.ts kind sample [n] : misses with the score the right answer got.
import {readFileSync} from "node:fs"
import {open} from "../src/index.ts"
const [kind,sample,n="60",script]=process.argv.slice(2)
const places=new Map(readFileSync("/Volumes/Code/CyrusNuevoDia/geocodelm/data/train/places.jsonl","utf8").trimEnd().split("\n").map(l=>JSON.parse(l)).map(p=>[p.id,p]))
const g=open(new URL("../dist/places.bin",import.meta.url))
const re=script&&new RegExp(`\\p{Script=${script}}`,"u")
const rows=readFileSync(new URL("samples.jsonl",import.meta.url),"utf8").split("\n").map(l=>JSON.parse(l)).filter(r=>r.kind===kind&&r.sample===sample&&(!re||re.test(r.query)))
let k=0
for(const r of rows){const h=g.forward(r.query);const ok=h&&Math.hypot(h.lat-r.lat,h.lng-r.lng)<.3;if(ok)continue;if(k++>=+n)break
 const b=g.guess(r.query).sort((a,b)=>b.score-a.score);const p=places.get(r.id);const i=b.findIndex(x=>{const q=g.place(x.place);return Math.hypot(q.lat-r.lat,q.lng-r.lng)<.3})
 console.log(`${r.query} [${g.hear(r.query)}] => ${h?.name} ${h?.country} ${b[0]?.score.toFixed(1)} ${b[0]?.how} | want ${p.name} ${p.country} ${p.population} ${i<0?"-":"#"+i+" "+b[i].score.toFixed(1)}`)}
