import {readFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const dev=read("bench/dev.jsonl"),places=read("train/places.jsonl"),aliases=read("train/aliases.jsonl")
const byId=new Map(places.map(p=>[p.id,p]))
const script=s=>{for(const n of ["Han","Hiragana","Katakana","Hangul","Cyrillic","Arabic","Hebrew","Greek","Devanagari","Bengali","Thai","Georgian","Armenian","Tamil","Telugu","Gujarati","Gurmukhi","Kannada","Malayalam","Myanmar","Khmer","Ethiopic","Sinhala","Lao","Tibetan","Oriya","Latin"])if(new RegExp(`\\p{Script=${n}}`,"u").test(s))return n;return "?"}
const count=(a)=>{const m={};for(const x of a)m[x]=(m[x]??0)+1;return Object.entries(m).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+":"+v).join(" ")}
for(const k of ["alias-known-other","alias-new-other"])for(const s of ["uniform","weighted"])console.log(k,s,count(dev.filter(r=>r.kind==k&&r.sample==s).map(r=>script(r.query))))
console.log("train",count(aliases.map(a=>script(a.text))))
console.log("ids in dev missing from places",dev.filter(r=>r.id&&!byId.has(r.id)).length)
const show=(k,s,n,step=7)=>{console.log("==",k,s);dev.filter(r=>r.kind==k&&r.sample==s).filter((_,i)=>i%step==0).slice(0,n).forEach(r=>{const p=byId.get(r.id);console.log(`${r.query}  <=  ${p?.name} | ${p?.ascii} ${p?.country} ${p?.population}`)})}
show("typo","weighted",70);show("typo","uniform",30)
for(const k of ["alias-known-latin","alias-new-latin","alias-known-other","alias-new-other"])show(k,"weighted",70)
