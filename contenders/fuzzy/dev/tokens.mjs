// Which extra words do aliases carry, and which countries does each script favour?
import {readFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const places=read("train/places.jsonl"),aliases=read("train/aliases.jsonl");const byId=new Map(places.map(p=>[p.id,p]))
const first={},last={}
for(const a of aliases){const w=a.text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);if(w.length<2)continue;const n=byId.get(a.id).name.toLowerCase();if(!n.includes(w[0]))first[w[0]]=(first[w[0]]??0)+1;if(!n.includes(w.at(-1)))last[w.at(-1)]=(last[w.at(-1)]??0)+1}
const top=(m,n)=>Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,n).map(x=>x.join(":")).join(" ")
console.log("FIRST",top(first,170));console.log("LAST",top(last,220))
const hanEnd={};for(const a of aliases)if(/^\p{Script=Han}{3,}$/u.test(a.text)){const c=a.text.at(-1);hanEnd[c]=(hanEnd[c]??0)+1}console.log("HAN",top(hanEnd,30))
const total=places.reduce((s,p)=>s+p.population,0),pop={};for(const p of places)pop[p.country]=(pop[p.country]??0)+p.population/total
const nAl={};for(const a of aliases)nAl[a.id]=(nAl[a.id]??0)+1
for(const S of ["Cyrillic","Arabic","Han","Katakana","Devanagari","Hangul","Armenian","Hebrew","Greek","Bengali","Ethiopic","Gurmukhi","Georgian","Thai","Tamil"]){const re=new RegExp(`\\p{Script=${S}}`,"u");const m={};let t=0;for(const a of aliases)if(re.test(a.text)){const p=byId.get(a.id);const w=p.population/nAl[a.id];m[p.country]=(m[p.country]??0)+w;t+=w}
 console.log(S,Object.entries(m).filter(([,v])=>v/t>.004).map(([c,v])=>[c,Math.log(v/t/pop[c]),v/t]).sort((a,b)=>b[1]-a[1]).slice(0,14).map(([c,l,s])=>`${c} ${l.toFixed(1)} (${(100*s).toFixed(1)}%)`).join(" "))}
