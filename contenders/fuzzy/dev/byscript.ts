import {readFileSync} from "node:fs"
globalThis.TUNE=JSON.parse(process.env.TUNE??"{}");if(TUNE.em)Object.assign(TUNE,JSON.parse(readFileSync(new URL(TUNE.em,import.meta.url),"utf8")))
const {open}=await import("../src/index.ts")
const rows=readFileSync(new URL("samples.jsonl",import.meta.url),"utf8").trimEnd().split("\n").map(l=>JSON.parse(l)).filter(r=>(r.kind==="other"||r.kind==="latin")&&r.sample==="weighted")
const g=open(new URL("../dist/places.bin",import.meta.url))
const near=(r,h)=>h&&Math.abs(h.lat-r.lat)<.225&&Math.abs(h.lng-r.lng)*Math.cos(r.lat*Math.PI/180)<.225
const script=s=>{for(const n of ["Han","Hiragana","Katakana","Hangul","Cyrillic","Arabic","Hebrew","Greek","Devanagari","Bengali","Thai","Georgian","Armenian","Tamil","Telugu","Gujarati","Gurmukhi","Kannada","Malayalam","Myanmar","Khmer","Ethiopic","Sinhala","Lao","Tibetan","Oriya"])if(new RegExp(`\\p{Script=${n}}`,"u").test(s))return n;return "Latin"}
const by={}
for(const r of rows){const k=script(r.query);const e=by[k]??=[0,0,0,0];e[0]++;const h=g.forward(r.query);if(near(r,h)){e[1]++;e[2]++;e[3]++;continue}
 const gs=g.guess(r.query).sort((a,b)=>b.score-a.score);const i=gs.findIndex(x=>near(r,g.place(x.place)));if(i>=0){e[3]++;if(gs[0].score-gs[i].score<3)e[2]++}}
console.log("script n first within3nats inCandidates")
for(const [k,e] of Object.entries(by).sort((a,b)=>b[1][0]-a[1][0]))console.log(k.padEnd(12),String(e[0]).padStart(5),...e.slice(1).map(x=>(100*x/e[0]).toFixed(0).padStart(5)))
