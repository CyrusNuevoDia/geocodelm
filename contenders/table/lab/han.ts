import { aliases, evalSet, places } from "./common.ts"
const e = evalSet(false).filter((a) => /\p{Script=Han}/u.test(a.text))
const by: Record<string, number> = {}; let t = 0
for (const a of e) { by[places[a.i].country] = (by[places[a.i].country] ?? 0) + a.pi; t += a.pi }
console.log(e.length, t, Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => k + (v / t).toFixed(2)).join(" "))
for (const c of ["CN", "JP", "US"]) console.log(c, e.filter((a) => places[a.i].country === c).slice(0, 25).map((a) => a.text + "=" + places[a.i].name).join(" "))
const m = evalSet(true).slice(0, 1500)
let i = 0; for (const a of m) if (i++ % 12 === 0) process.stdout.write(a.text + "=" + places[a.i].name + "; ")
