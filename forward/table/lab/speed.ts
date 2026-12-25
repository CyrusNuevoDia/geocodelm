// node lab/speed.ts <size> : best startup of several, in fresh processes, with CPU time
import { execFileSync } from "node:child_process"
const dist = new URL(`../${process.argv[2]}/dist/index.js`, import.meta.url).href
const runs = Array.from({ length: +(process.argv[3] ?? 6) }, () => JSON.parse(execFileSync(process.execPath, ["-e", `const c=process.cpuUsage(),t=performance.now();import("${dist}").then(async m=>{await m.open();const u=process.cpuUsage(c);console.log(JSON.stringify([performance.now()-t,u.user/1000,process.memoryUsage().rss/1e6,(process.memoryUsage().arrayBuffers+process.memoryUsage().heapUsed+process.memoryUsage().external)/1e6]))})`]).toString()))
console.log(process.argv[2], "startup ms", runs.map((r) => Math.round(r[0])).join(" "), "best", Math.round(Math.min(...runs.map((r) => r[0]))), "cpu", Math.round(Math.min(...runs.map((r) => r[1]))), "rss MB", Math.round(runs[0][2]), "js+buffers MB", Math.round(runs[0][3]))
