import {readFileSync} from "node:fs"
import {open} from "../src/index.ts"
const g=open(new URL("../dist/places.bin",import.meta.url))
const rows=readFileSync(new URL("../../../data/bench/dev.jsonl",import.meta.url),"utf8").trimEnd().split("\n").map(l=>JSON.parse(l))
const show=(q)=>{const b=g.guess(q).sort((a,b)=>b.score-a.score).slice(0,4);console.log(q,"=>",b.map(x=>{const h=g.place(x.place);return `${h.name} ${h.country} ${x.score.toFixed(1)} ${x.how}`}).join(" | "))}
const args=process.argv.slice(2)
if(args.length)args.forEach(show)
else{rows.filter(r=>r.kind==="fake").map(r=>[g.forward(r.query)?.confidence??0,r.query]).sort((a,b)=>b[0]-a[0]).slice(0,60).forEach(r=>show(r[1]))}
