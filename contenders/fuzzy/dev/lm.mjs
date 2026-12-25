// Which character n-gram order explains the dev fakes best? Compare against held-in real names.
import {readFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const dev=read("bench/dev.jsonl"),places=read("train/places.jsonl")
const fold=s=>s.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()
const names=places.map(p=>fold(p.ascii))
const N=new Map()
for(const n of names){const s="^^^^^"+n+"$";for(let i=5;i<s.length;i++)for(let k=0;k<=5;k++){const c=s.slice(i-k,i);let e=N.get(k+c);if(!e)N.set(k+c,e={t:0,m:new Map()});e.t++;e.m.set(s[i],(e.m.get(s[i])??0)+1)}}
function nll(q,order){const s="^^^^^"+q+"$";let sum=0;for(let i=5;i<s.length;i++){let p=1/40;for(let k=0;k<=order;k++){const e=N.get(k+s.slice(i-k,i));if(!e)break;const u=e.m.size;p=((e.m.get(s[i])??0)+u*p)/(e.t+u)}sum-=Math.log(p)}return sum}
const zero=(q,order)=>{const s="^^^^^"+q+"$";let z=0;for(let i=5;i<s.length;i++){const e=N.get(order+s.slice(i-order,i));if(!e||!e.m.has(s[i]))z++}return z}
for(const k of ["fake","typo","exact","alias-new-latin"]){const rs=dev.filter(r=>r.kind===k).map(r=>fold(r.query));const chars=rs.reduce((a,b)=>a+b.length+1,0)
 console.log(k,"len",(chars/rs.length).toFixed(1),"nats/char",[1,2,3,4,5].map(o=>(rs.reduce((a,b)=>a+nll(b,o),0)/chars).toFixed(3)).join(" "),"rows with unseen ngram",[1,2,3,4,5].map(o=>rs.filter(q=>zero(q,o)).length).join(" "))}
