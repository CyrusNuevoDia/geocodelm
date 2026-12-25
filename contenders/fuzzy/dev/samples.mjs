// Tuning samples built from data/train alone, shaped like dev: aliases drawn by population or evenly, typed slips, and random names.
import {readFileSync,writeFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
let seed=12345;const rnd=()=>{seed=(seed+0x6d2b79f5)|0;let t=Math.imul(seed^(seed>>>15),1|seed);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296}
const places=read("train/places.jsonl"),aliases=read("train/aliases.jsonl")
const byId=new Map(places.map(p=>[p.id,p]))
const latin=s=>!/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(s)
const fold=s=>s.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()
const out=[]
const row=(kind,sample,query,p)=>out.push({kind,sample,query,id:p?.id,lat:p?.lat,lng:p?.lng})
const pick=(weights)=>{const cum=[];let s=0;for(const w of weights)cum.push(s+=w);return()=>{const x=rnd()*s;let lo=0,hi=cum.length-1;while(lo<hi){const m=(lo+hi)>>1;cum[m]>x?hi=m:lo=m+1}return lo}}
const N=1500
for(const [kind,test] of [["latin",latin],["other",s=>!latin(s)]]){
  const byPlace=new Map();for(const a of aliases)if(test(a.text)){const p=byId.get(a.id);if(fold(a.text)===fold(p.ascii)||fold(a.text)===fold(p.name))continue;let l=byPlace.get(a.id);if(!l)byPlace.set(a.id,l=[]);l.push(a.text)}
  const ids=[...byPlace.keys()],w=pick(ids.map(i=>byId.get(i).population))
  for(const sample of ["uniform","weighted"])for(let i=0;i<N;i++){const id=sample==="weighted"?ids[w()]:ids[Math.floor(rnd()*ids.length)];const l=byPlace.get(id);row(kind,sample,l[Math.floor(rnd()*l.length)],byId.get(id))}}
const near={};const R=["qwertyuiop","asdfghjkl","zxcvbnm"];R.forEach((r,y)=>[...r].forEach((c,x)=>{near[c]="";R.forEach((q,v)=>[...q].forEach((d,u)=>{if(d!==c&&Math.abs(v-y)<=1&&Math.abs(u+v/2-x-y/2)<=1)near[c]+=d}))}))
const slip=s=>{for(;;){const i=Math.floor(rnd()*s.length),k=Math.floor(rnd()*4);if(k===0&&s[i]!==" ")return s.slice(0,i)+s.slice(i+1);if(k===1&&i+1<s.length&&s[i]!==s[i+1])return s.slice(0,i)+s[i+1]+s[i]+s.slice(i+2);if(k===2&&near[s[i]])return s.slice(0,i)+near[s[i]][Math.floor(rnd()*near[s[i]].length)]+s.slice(i+1);if(k===3&&s[i]!==" ")return s.slice(0,i)+s[i]+s.slice(i)}}
const known=new Set(places.flatMap(p=>[fold(p.name),fold(p.ascii)]))
const long=places.filter(p=>/^[a-z ]{5,}$/.test(fold(p.ascii)));const w=pick(long.map(p=>p.population))
for(const sample of ["uniform","weighted"])for(let i=0;i<N;){const p=sample==="weighted"?long[w()]:long[Math.floor(rnd()*long.length)];const f=fold(p.ascii);let q=slip(f);if(f.length>8&&rnd()<.38)q=slip(q);q=q.replace(/ +/g," ").trim();if(known.has(q))continue;row("typo",sample,q,p);i++}
// Random names from letter 4-grams: Latin from place names, other scripts from their aliases.
function chain(texts){const m=new Map();for(const t of texts){const s="^^^"+t+"$";for(let i=3;i<s.length;i++){const c=s.slice(i-3,i);let l=m.get(c);if(!l)m.set(c,l=[]);l.push(s[i])}}
 return()=>{for(;;){let s="^^^";for(;;){const l=m.get(s.slice(-3));const c=l[Math.floor(rnd()*l.length)];if(c==="$")break;s+=c}s=s.slice(3);if(s.length>=5&&s.length<=30)return s}}}
const g=chain(places.map(p=>fold(p.ascii)));for(let i=0;i<4000;){const q=g();if(!known.has(q)){row("fake",undefined,q);i++}}
for(const S of ["Cyrillic","Arabic","Han","Katakana","Devanagari","Hangul","Hebrew","Greek","Armenian","Georgian","Thai","Ethiopic","Bengali","Gurmukhi"]){const re=new RegExp(`\\p{Script=${S}}`,"u");const T=aliases.filter(a=>re.test(a.text)).map(a=>a.text);const set=new Set(T);const g=chain(T);for(let i=0,tries=0;i<200&&tries<20000;tries++){const q=S==="Han"?(()=>{let s="";const n=2+Math.floor(rnd()*4);while(s.length<n){const t=T[Math.floor(rnd()*T.length)];s+=t[Math.floor(rnd()*t.length)]}return s})():g();if(!set.has(q)&&re.test(q)){row("fake-"+S,undefined,q);i++}}}
writeFileSync(new URL("samples.jsonl",import.meta.url),out.map(r=>JSON.stringify(r)).join("\n"))
const c={};for(const r of out)c[r.kind]=(c[r.kind]??0)+1;console.log(c)
