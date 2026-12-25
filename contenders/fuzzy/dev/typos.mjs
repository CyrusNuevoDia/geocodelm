import {readFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const dev=read("bench/dev.jsonl"),places=read("train/places.jsonl")
const byId=new Map(places.map(p=>[p.id,p]))
const fold=s=>s.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()
function dl(a,b){const m=a.length,n=b.length,d=Array.from({length:m+1},(_,i)=>[i]);for(let j=0;j<=n;j++)d[0][j]=j
for(let i=1;i<=m;i++)for(let j=1;j<=n;j++){d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]!==b[j-1]));if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])d[i][j]=Math.min(d[i][j],d[i-2][j-2]+1)}
let i=m,j=n;const ops=[];while(i||j){if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1]&&a[i-1]!==b[j-1]&&d[i][j]===d[i-2][j-2]+1){ops.push("T"+b[j-2]+b[j-1]);i-=2;j-=2}else if(i&&j&&d[i][j]===d[i-1][j-1]+(a[i-1]!==b[j-1])){if(a[i-1]!==b[j-1])ops.push("S"+b[j-1]+a[i-1]);i--;j--}else if(j&&d[i][j]===d[i][j-1]+1){ops.push("D"+b[j-1]);j--}else{ops.push("I"+a[i-1]+(a[i-1]===a[i-2]||a[i-1]===a[i]?"dup":""));i--}}
return [d[m][n],ops]}
const hist={},kinds={},subs={}
for(const r of dev.filter(r=>r.kind==="typo")){const p=byId.get(r.id);const [a,ao]=dl(r.query,fold(p.ascii)),[b,bo]=dl(r.query,fold(p.name));const [d,o]=a<=b?[a,ao]:[b,bo];const L=Math.min(30,fold(p.ascii).length);(hist[L]??={})[d]=(hist[L][d]??0)+1;for(const x of o){const k=x[0]+(x.endsWith("dup")?"dup":"");kinds[k]=(kinds[k]??0)+1;if(x[0]==="S")subs[x.slice(1)]=(subs[x.slice(1)]??0)+1}}
console.log(hist,kinds,Object.entries(subs).sort((a,b)=>b[1]-a[1]).map(x=>x.join(":")).join(" "))
// fold gap
console.log("fold(ascii)!=fold(name)",places.filter(p=>fold(p.ascii)!==fold(p.name)).length)
const m={};for(const p of places)for(const c of fold(p.name))if(!/[a-z0-9 ]/.test(c))m[c]=(m[c]??0)+1
console.log(Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,60).map(x=>x.join(":")).join(" "))
const names=new Set(places.flatMap(p=>[fold(p.name),fold(p.ascii)]))
console.log("unique",names.size,"chars",[...names].reduce((a,b)=>a+b.length,0),"fakes exact",dev.filter(r=>r.kind==="fake"&&names.has(fold(r.query))).length)
const gap=places.filter(p=>fold(p.ascii)!==fold(p.name));for(let i=0;i<gap.length;i+=Math.floor(gap.length/60))console.log(gap[i].name,"|",gap[i].ascii,gap[i].country)
