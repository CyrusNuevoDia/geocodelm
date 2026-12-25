import {readFileSync} from "node:fs"
import zlib from "node:zlib"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const dev=read("bench/dev.jsonl"),places=read("train/places.jsonl"),aliases=read("train/aliases.jsonl")
const byId=new Map(places.map(p=>[p.id,p])), al=new Map()
for(const a of aliases){let l=al.get(a.id);if(!l)al.set(a.id,l=[]);l.push(a.text)}
const han=/^\p{Script=Han}+$/u
const counts=new Map()
let pairs=0
for(const [id,list] of al){const H=list.filter(t=>han.test(t)&&t.length>1);if(!H.length)continue
 const P=list.filter(t=>/^[a-zü]+( [a-zü]+)+$/.test(t))
 for(const h of H)for(const p of P){const s=p.split(" ");if(s.length!==[...h].length)continue;pairs++;[...h].forEach((c,i)=>{let m=counts.get(c);if(!m)counts.set(c,m={});m[s[i]]=(m[s[i]]??0)+1})}}
const table=new Map([...counts].map(([c,m])=>[c,Object.entries(m).sort((a,b)=>b[1]-a[1])]))
console.log("pairs",pairs,"chars",table.size,"syllables",new Set([...table.values()].map(v=>v[0][0])).size)
// collator order check
const col=new Intl.Collator("zh-u-co-pinyin");console.log(col.resolvedOptions())
const chars=[...table.keys()].sort(col.compare)
let last="",runs=0;const seen=new Set();let bad=0
for(const c of chars){const s=table.get(c)[0][0];if(s!==last){runs++;if(seen.has(s))bad++;seen.add(s);last=s}}
console.log("runs in collation order",runs,"vs syllables",seen.size)
console.log(chars.slice(0,60).map(c=>c+table.get(c)[0][0]).join(" "))
const all=new Set();for(const a of aliases)for(const c of a.text)if(/\p{Script=Han}/u.test(c))all.add(c)
console.log("distinct han in aliases",all.size,"not in table",[...all].filter(c=>!table.has(c)).length)
let miss=0,tot=0;for(const r of dev)if(/^\p{Script=Han}+$/u.test(r.query))for(const c of r.query){tot++;if(!table.has(c))miss++}
console.log("dev han chars",tot,"missing",miss)
const bySyl=new Map();for(const [c,v] of table){const s=v[0][0];bySyl.set(s,(bySyl.get(s)??"")+c)}
const blob=[...bySyl].sort().map(([s,c])=>s+[...c].sort().join("")).join("");console.log("table brotli",zlib.brotliCompressSync(blob).length)
const hz=dev.filter(r=>r.kind.endsWith("other")&&r.sample==="weighted"&&/\p{Script=Han}/u.test(r.query));const cc={};for(const r of hz){const c=byId.get(r.id).country;cc[c]=(cc[c]??0)+1};console.log(cc)
console.log(hz.map(r=>r.query+"="+byId.get(r.id).name+" "+byId.get(r.id).country).join("; "))
