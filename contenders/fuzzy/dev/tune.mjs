// node dev/tune.mjs '{"a":1}' '{"b":2}' ... : runs trials four at a time on top of BASE
import {spawn} from "node:child_process"
const base=JSON.parse(process.env.BASE??"{}"),jobs=process.argv.slice(2);let next=0
const run=()=>{const j=jobs[next++];if(j===undefined)return;const p=spawn("node",[new URL("trial.ts",import.meta.url).pathname],{env:{...process.env,TUNE:JSON.stringify({...base,...JSON.parse(j)})}});let o="",e="";p.stdout.on("data",d=>o+=d);p.stderr.on("data",d=>e+=d);p.on("close",()=>{console.log(j.padEnd(34),o.trim()||e.slice(0,300));run()})}
for(let i=0;i<4;i++)run()
