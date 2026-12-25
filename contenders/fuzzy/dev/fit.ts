// What do real alias/name pairs cost? Aligns train aliases with names and prints -log frequencies to compare with the hand-set tiers.
import {readFileSync} from "node:fs"
import {SOUNDS,spoken,swapCosts,added,dropped} from "../src/sounds.ts"

import {fold} from "../src/letters.ts"
import {sound} from "../src/scripts.ts"
import {parseSounds} from "../src/patterns.ts"
const places=new Map(readFileSync("/Volumes/Code/CyrusNuevoDia/geocodelm/data/train/places.jsonl","utf8").trimEnd().split("\n").map(l=>JSON.parse(l)).map(p=>[p.id,p]))
const rows=readFileSync(new URL("samples.jsonl",import.meta.url),"utf8").split("\n").map(l=>JSON.parse(l))
const want=process.argv[2]??"latin"
const n=SOUNDS.length
let S=swapCosts.map(r=>[...r]),D=[...SOUNDS].map(dropped),I=[...SOUNDS].map(added)
const re=process.argv[3]&&new RegExp(`\\p{Script=${process.argv[3]}}`,"u")
const pairs=rows.filter(r=>r.kind===want&&(!re||re.test(r.query))).map(r=>{const p=places.get(r.id);const words=r.query.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);const q=parseSounds(want==="latin"?latin(fold(r.query)):words.map(w=>sound(w,()=>"")??latin(w)).join(""));
 const name=[...spoken(p.name.toLowerCase(),p.country)].map(c=>SOUNDS.indexOf(c)).filter(c=>c>0).filter((c,i,a)=>c!==a[i-1]);return{r,p,q,name}})
let kept=0
for(let round=0;round<6;round++){const C=S.map(r=>r.map(()=>0.02)),Dc=D.map(()=>.1),Ic=I.map(()=>.1),T=D.map(()=>.2);kept=0;const alt=[0,0,0,0,0];let opt=[0,0]
 for(const {q,name} of pairs){const m=q.length,k=name.length;if(!m||!k)continue;const d=Array.from({length:m+1},()=>new Float64Array(k+1));const sub=(i,j)=>{let b=1e9,w=0;[...q[i].sounds].forEach((a,x)=>{const c=x*.4+S[SOUNDS.indexOf(a)][name[j]];if(c<b){b=c;w=x}});return[b,w]}
  const ins=i=>q[i].optional?.4:I[SOUNDS.indexOf(q[i].sounds[0])]
  for(let i=1;i<=m;i++)d[i][0]=d[i-1][0]+ins(i-1);for(let j=1;j<=k;j++)d[0][j]=d[0][j-1]+D[name[j-1]]
  for(let i=1;i<=m;i++)for(let j=1;j<=k;j++)d[i][j]=Math.min(d[i-1][j]+ins(i-1),d[i][j-1]+D[name[j-1]],d[i-1][j-1]+sub(i-1,j-1)[0])
  if(d[m][k]>2.2*Math.max(m,k))continue;kept++
  let i=m,j=k;while(i||j){if(i&&j){const[c,w]=sub(i-1,j-1);if(Math.abs(d[i][j]-d[i-1][j-1]-c)<1e-9){C[SOUNDS.indexOf(q[i-1].sounds[w])][name[j-1]]++;T[name[j-1]]++;if(q[i-1].sounds.length>1)alt[Math.min(4,w)]++;if(q[i-1].optional)opt[0]++;i--;j--;continue}}
   if(j&&Math.abs(d[i][j]-d[i][j-1]-D[name[j-1]])<1e-9){Dc[name[j-1]]++;T[name[j-1]]++;j--}else{if(q[i-1].optional)opt[1]++;else Ic[SOUNDS.indexOf(q[i-1].sounds[0])]++;i--}}}
 const total=T.reduce((a,b)=>a+b,0)
 S=S.map((r,a)=>r.map((_,b)=>-Math.log(C[a][b]/T[b])));D=Dc.map((c,b)=>-Math.log(c/T[b]));I=Ic.map(c=>-Math.log(c/total));D[0]=I[0]=99
 if(round===5)console.log("alternatives used",alt,"optional kept/dropped",opt)}
console.log(want,"kept",kept,"of",pairs.length)
const f=x=>x.toFixed(1)
console.log("match",[...SOUNDS].slice(1).map((c,i)=>c+f(S[i+1][i+1])).join(" "))
console.log("del  ",[...SOUNDS].slice(1).map((c,i)=>c+f(D[i+1])).join(" "))
console.log("ins  ",[...SOUNDS].slice(1).map((c,i)=>c+f(I[i+1])).join(" "))
const list=[];for(let a=1;a<n;a++)for(let b=1;b<n;b++)if(a!==b)list.push([S[a][b],SOUNDS[a]+"<"+SOUNDS[b]])
list.sort((a,b)=>a[0]-b[0]);console.log("subs (heard<name)",list.slice(0,150).map(([c,p])=>p+f(c)).join(" "))
