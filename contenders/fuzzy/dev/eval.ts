// node dev/eval.ts [dev|train] [kind-to-list] : where rows are lost - not retrieved, retrieved but outranked, or below the cut-off.
import {readFileSync} from "node:fs"
globalThis.TUNE=JSON.parse(process.env.TUNE??"{}");if(TUNE.em)Object.assign(TUNE,JSON.parse(readFileSync(new URL(TUNE.em,import.meta.url),"utf8")))
const {open}=await import("../src/index.ts")
const [set="dev",list,sample="weighted"]=process.argv.slice(2)
const rows=readFileSync(new URL(set==="dev"?"../../../data/bench/dev.jsonl":"samples.jsonl",import.meta.url),"utf8").trimEnd().split("\n").map(l=>JSON.parse(l)).filter(r=>r.kind!=="reverse")
const t0=performance.now();const g=open(new URL("../dist/places.bin",import.meta.url));console.log("startup",Math.round(performance.now()-t0))
const km=(a,b,c,d)=>{const r=Math.PI/180;return 12742*Math.asin(Math.sqrt(Math.sin((c-a)*r/2)**2+Math.cos(a*r)*Math.cos(c*r)*Math.sin((d-b)*r/2)**2))}
const times=[]
for(const r of rows){const t=performance.now();r.hit=g.forward(r.query);times.push(performance.now()-t);r.c=r.hit?.confidence??-1;r.near=r.hit&&r.lat!==undefined&&km(r.lat,r.lng,r.hit.lat,r.hit.lng)<=25}
times.sort((a,b)=>a-b);console.log("ms p50",times[times.length>>1].toFixed(2),"p95",times[Math.floor(times.length*.95)].toFixed(2))
const fk=rows.filter(r=>r.kind==="fake").map(r=>r.c).sort((a,b)=>b-a);const cut=fk[Math.floor(fk.length*.05)]
const groups=Map.groupBy(rows,r=>r.kind+" "+(r.sample??""))
let head=0,n=0
for(const [k,rs] of groups){const pc=f=>(100*rs.filter(f).length/rs.length).toFixed(1).padStart(6);if(k.startsWith("fake")){console.log(k.padEnd(28),"answered",pc(r=>r.c>cut));continue}
 console.log(k.padEnd(28),"first",pc(r=>r.near),"  correct",pc(r=>r.near&&r.c>cut),"  wrong",pc(r=>!r.near&&r.c>cut));if(k.endsWith("weighted")){head+=100*rs.filter(r=>r.near&&r.c>cut).length/rs.length;n++}}
if(process.env.VIA){const via={};for(const r of rows.filter(r=>r.kind==="fake"&&r.c>cut)){const v=g.guess(r.query).sort((a,b)=>b.score-a.score)[0]?.via;via[v]=(via[v]??0)+1}console.log(via);for(const r of rows.filter(r=>r.kind==="fake"&&r.c>cut)){const b=g.guess(r.query).sort((a,b)=>b.score-a.score)[0];console.log("  ",r.query,"=>",r.hit.name,r.hit.country,b?.score.toFixed(1),b?.via)}}
console.log("cutoff",cut.toFixed(3),"HEADLINE",(head/n).toFixed(2))
if(list)for(const r of rows.filter(r=>r.kind===list&&r.sample===sample&&!(r.near&&r.c>cut)).slice(0,90)){const best=g.guess(r.query).sort((a,b)=>b.score-a.score);console.log(r.near?"LOW ":"MISS",r.query,"=>",r.hit?.name,r.hit?.country,r.c.toFixed(2),"| want",r.id)}
