// One tuning trial on the train samples: TUNE='{...}' node dev/trial.ts
import {readFileSync} from "node:fs"
globalThis.TUNE=JSON.parse(process.env.TUNE??"{}");if(TUNE.em)Object.assign(TUNE,JSON.parse(readFileSync(new URL(TUNE.em,import.meta.url),"utf8")))
const {open}=await import("../src/index.ts")
const all=readFileSync(new URL("samples.jsonl",import.meta.url),"utf8").trimEnd().split("\n").map(l=>JSON.parse(l))
const take=(k,s,n)=>all.filter(r=>r.kind===k&&(!s||r.sample===s)).slice(0,n)
const F=+(process.env.N??1)
const sets={latin:take("latin","weighted",900*F),other:take("other","weighted",900*F),typo:take("typo","weighted",500*F),latinU:take("latin","uniform",150*F),otherU:take("other","uniform",150*F),typoU:take("typo","uniform",150*F),fake:take("fake",undefined,2000*F)}
const g=open(new URL("../dist/places.bin",import.meta.url))
const near=(r,h)=>h&&Math.abs(h.lat-r.lat)<.225&&Math.abs(h.lng-r.lng)*Math.cos(r.lat*Math.PI/180)<.225
for(const rs of Object.values(sets))for(const r of rs){const h=g.forward(r.query);r.c=h?.confidence??-1;r.ok=near(r,h)}
const cut=sets.fake.map(r=>r.c).sort((a,b)=>b-a)[Math.floor(sets.fake.length*.05)]
const pc=k=>100*sets[k].filter(r=>r.ok&&r.c>cut).length/sets[k].length,f1=k=>100*sets[k].filter(r=>r.ok).length/sets[k].length
const [l,o,t]=["latin","other","typo"].map(pc)
console.log(JSON.stringify({score:+((200+2*l+2*o+t)/7).toFixed(2),latin:+l.toFixed(1),other:+o.toFixed(1),typo:+t.toFixed(1),first:["latin","other","typo"].map(k=>+f1(k).toFixed(1)),uniform:["latinU","otherU","typoU"].map(k=>+pc(k).toFixed(0)),cut:+cut.toFixed(3)}))
