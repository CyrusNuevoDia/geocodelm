import {readFileSync} from "node:fs"
const D=new URL("../../../data/",import.meta.url)
const read=f=>readFileSync(new URL(f,D),"utf8").trimEnd().split("\n").map(JSON.parse)
const places=read("train/places.jsonl")
const S={ł:"l",ø:"o",đ:"d",ð:"d",þ:"th",æ:"ae",œ:"oe",ß:"ss",ı:"i",ə:"a",ħ:"h"}
const U={ä:"ae",ö:"oe",ü:"ue"}
const fold=s=>s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu,"").replace(/[łøđðþæœßıəħ]/g,c=>S[c]).replace(/[^\p{L}\p{N}]+/gu," ").trim()
const alt=s=>fold(s.toLowerCase().normalize("NFC").replace(/[äöü]/g,c=>U[c]))
let a=0,b=0,c=0,by={},rest=[]
for(const p of places){const t=fold(p.ascii),x=fold(p.name)===t,y=alt(p.name)===t
 if(x&&y)a++;else if(y){b++;by[p.country]??=[0,0];by[p.country][0]++}else if(x){c++;by[p.country]??=[0,0];by[p.country][1]++}else rest.push(p.name+"|"+p.ascii+" "+p.country)}
console.log("both",a,"umlaut variant only",b,"plain only though umlaut",c,"neither",rest.length)
console.log(Object.entries(by).sort((x,y)=>y[1][0]+y[1][1]-x[1][0]-x[1][1]).slice(0,30).map(([k,v])=>k+":"+v).join(" "))
for(let i=0;i<rest.length;i+=Math.ceil(rest.length/60))console.log(rest[i])
