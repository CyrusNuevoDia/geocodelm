// node models/countries/rules/asia/try/tune.ts [packs=...] [rounds=2]: sets SIGNS in read.ts by trying one sign at a time on the tuning halves.
// Each kind of search counts by the square root of its rows, so 350 Japanese sights don't outvote the rest.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../../../../evals/places.ts"
import { readStore } from "../format.ts"
import { openStore, SIGNS } from "../read.ts"
import { largeRows, tuningRows } from "./rows.ts"

const folder = process.argv.find((a) => a.startsWith("packs="))?.slice(6) ?? "datasets/packs/asia/dist"
const signs = { ...SIGNS }
const packs = new Map(["CN", "JP", "TW", "HK", "MO", "KR"].map((c) => { const b = readFileSync(`${folder}/${c}.bin`); return [c, openStore(readStore(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer), signs)] }))
const most = 150
const groups = Map.groupBy([...tuningRows([...packs.keys()], false, "asia:tune"), ...largeRows()], (r) => `${r.country} ${r.test} ${r.kind}`)
for (const [k, of] of groups) groups.set(k, of.filter((_, i) => i % Math.ceil(of.length / most) === 0))
const rows = [...groups.values()].flat()
function score() {
  let sum = 0, all = 0, right = 0
  for (const of of groups.values()) {
    const n = of.filter((r) => {
      const pack = packs.get(r.country)!, [top] = pack.readings(r.query)
      return !!top && distanceKm(pack.store.lat[top.id], pack.store.lng[top.id], r.lat, r.lng) <= r.km
    }).length
    const w = Math.sqrt(of.length)
    sum += (w * n) / of.length; all += w; right += n
  }
  return { mean: (100 * sum) / all, right }
}
let best = score()
console.log(rows.length, "searches, start", best)
for (let round = 0; round < +(process.argv.find((a) => a.startsWith("rounds="))?.slice(7) ?? 2); round++) for (const key of Object.keys(signs) as (keyof typeof signs)[]) {
  for (const by of [0.65, 1.5]) {
    const old: number = signs[key]
    signs[key] = +(old * by).toFixed(3)
    const now = score()
    // A gain of one search in one kind is luck, so it takes more than that.
    if (now.mean > best.mean + 0.05) { best = now; console.log(key, old, "->", signs[key], now) } else signs[key] = old
  }
}
console.log(JSON.stringify(signs))
