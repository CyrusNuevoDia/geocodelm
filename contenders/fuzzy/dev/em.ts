// Experiment: fit the confusion costs to train aliases by EM (hard alignments). Writes dev/em.json for TUNE.swap / TUNE.add / TUNE.drop.
import {readFileSync,writeFileSync} from "node:fs"
import {SOUNDS,spoken,swapCosts,added,dropped} from "../src/sounds.ts"
import {hearings} from "../src/hear.ts"
const read=f=>readFileSync("/Volumes/Code/CyrusNuevoDia/geocodelm/data/train/"+f,"utf8").trimEnd().split("\n").map(l=>JSON.parse(l))
const places=new Map(read("places.jsonl").map(p=>[p.id,p]))
const aliases=read("aliases.jsonl")
const N=+(process.argv[2]??60000)
const total=aliases.map(a=>Math.sqrt(places.get(a.id).population+100));let s=0;const cum=total.map(x=>s+=x)
let seed=7;const rnd=()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff}
const pick=()=>{const x=rnd()*s;let lo=0,hi=cum.length-1;while(lo<hi){const m=(lo+hi)>>1;cum[m]>x?hi=m:lo=m+1}return lo}
const n=SOUNDS.length,ix=c=>SOUNDS.indexOf(c)
const pairs=[];for(let i=0;i<N;i++){const a=aliases[pick()],p=places.get(a.id);const words=a.text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);if(!words.length)continue
 const [h]=hearings(words,()=>"");const q=h.heard,name=[...spoken(p.name.toLowerCase(),p.country)].map(ix).filter(c=>c>0).filter((c,i,a)=>c!==a[i-1]);if(q.length&&name.length)pairs.push({q:q.map(x=>({s:[...x.sounds].map(ix),o:x.optional})),name,abjad:h.silent<.5})}
let S=swapCosts.map(r=>[...r]),D=[...SOUNDS].map(dropped),I=[...SOUNDS].map(added)
for(let round=0;round<5;round++){const C=S.map(r=>r.map(()=>.05)),Dc=D.map(()=>.5),Ic=I.map(()=>.5),T=D.map(()=>2.1);let kept=0,sum=0
 for(const {q,name,abjad} of pairs){if(abjad)continue;const m=q.length,k=name.length;const d=Array.from({length:m+1},()=>new Float64Array(k+1));
  const sub=(i,j)=>{let b=1e9,w=0;const t=q[i].s;for(let x=0;x<t.length;x++){const c=x*.7+S[t[x]][name[j]];if(c<b){b=c;w=x}}return[b,w]};const ins=i=>q[i].o==="?"?.6:q[i].o?1.5:I[q[i].s[0]]
  for(let i=1;i<=m;i++)d[i][0]=d[i-1][0]+ins(i-1);for(let j=1;j<=k;j++)d[0][j]=d[0][j-1]+D[name[j-1]]
  for(let i=1;i<=m;i++)for(let j=1;j<=k;j++)d[i][j]=Math.min(d[i-1][j]+ins(i-1),d[i][j-1]+D[name[j-1]],d[i-1][j-1]+sub(i-1,j-1)[0])
  if(d[m][k]>1.8*Math.max(m,k))continue;kept++;sum+=d[m][k]
  let i=m,j=k;while(i||j){if(i&&j){const[c,w]=sub(i-1,j-1);if(Math.abs(d[i][j]-d[i-1][j-1]-c)<1e-9){C[q[i-1].s[w]][name[j-1]]++;T[name[j-1]]++;i--;j--;continue}}
   if(j&&Math.abs(d[i][j]-d[i][j-1]-D[name[j-1]])<1e-9){Dc[name[j-1]]++;T[name[j-1]]++;j--}else{if(!q[i-1].o)Ic[q[i-1].s[0]]++;i--}}}
 const all=T.reduce((a,b)=>a+b,0)
 S=S.map((r,a)=>r.map((_,b)=>Math.min(12,-Math.log(C[a][b]/T[b]))));D=Dc.map((c,b)=>-Math.log(c/T[b]));I=Ic.map(c=>Math.min(12,-Math.log(c/all)));D[0]=I[0]=0
 console.log(round,"kept",kept,"mean cost",(sum/kept).toFixed(2))}
const f=x=>x.toFixed(1)
console.log("match",[...SOUNDS].slice(1).map((c,i)=>c+f(S[i+1][i+1])).join(" "));console.log("drop",[...SOUNDS].slice(1).map((c,i)=>c+f(D[i+1])).join(" "));console.log("add",[...SOUNDS].slice(1).map((c,i)=>c+f(I[i+1])).join(" "))
const list=[];for(let a=1;a<n;a++)for(let b=1;b<n;b++)if(a!==b)list.push([S[a][b],SOUNDS[a]+SOUNDS[b]]);list.sort((a,b)=>a[0]-b[0]);console.log(list.slice(0,190).map(([c,p])=>p+f(c)).join(" "))
writeFileSync(new URL("em.json",import.meta.url),JSON.stringify({swap:S,add:I,drop:D}))
