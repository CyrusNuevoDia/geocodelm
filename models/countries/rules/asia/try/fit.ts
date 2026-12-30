// node models/countries/rules/asia/try/fit.ts [packs=...]: fits WEIGHTS in open.ts, the chance that the first answer is right.
//
// Right and wrong answers come from the tuning halves. Text that names nothing in the country also counts as wrong answers:
// other countries' searches, blanks, and the searches of our other five countries. It gets a fifth of the weight, so that
// the number stays a chance for real searches. Checked on five folds, by search.
import { readFileSync } from "node:fs"
import { isHeld as isHeldOutside } from "../../../../../evals/cases.ts"
import { distanceKm } from "../../../../../evals/places.ts"
import { isHeld, rows as regional } from "../../../../../evals/countries/test/regional/rows.ts"
import { confidence, features, openPack } from "../open.ts"
import { largeRows, tuningRows } from "./rows.ts"

const folder = process.argv.find((a) => a.startsWith("packs="))?.slice(6) ?? "datasets/packs/asia/dist"
const names = ["CN", "JP", "TW", "HK", "MO", "KR"]
const packs = new Map(names.map((c) => { const b = readFileSync(`${folder}/${c}.bin`); return [c, openPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) as any] }))
type Sample = { query: string; x: number[]; y: number; w: number; fold: number; of: string; country: string }
let keys: string[] = []
const fold = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.codePointAt(0)!) >>> 0; return h % 5 }
const samples: Sample[] = [], asked = new Map<string, number>()
function add(country: string, query: string, of: string, right: (lat: number, lng: number) => boolean) {
  asked.set(country + of, (asked.get(country + of) ?? 0) + 1)
  const pack = packs.get(country), [top] = pack.readings(query)
  if (!top) return
  const f = features(top, pack.store.weight[top.id])
  keys = Object.keys(f)
  samples.push({ query, x: Object.values(f), y: +right(pack.store.lat[top.id], pack.store.lng[top.id]), w: 1, fold: fold(query), of, country })
}
const mine = [...tuningRows(names, false, "asia:confidence"), ...largeRows()]
for (const r of mine) add(r.country, r.query, r.test, (lat, lng) => distanceKm(lat, lng, r.lat, r.lng) <= r.km)
const blanks = JSON.parse(readFileSync("evals/forward/blanks-more.json", "utf8")).nonplaces.map((b: { text: string }) => b.text).filter((q: string) => !isHeldOutside(q))
const foreign = regional.filter((r) => !isHeld(r) && !names.includes(r.country)).map((r) => r.query)
for (const c of names) {
  for (const q of foreign) add(c, q, "foreign", () => false)
  for (const q of blanks) add(c, q, "blank", () => false)
  // Chinese and Taiwanese lists hold each other's cities, so only answers far from the truth count here.
  for (const r of mine) if (r.country !== c && r.test === "regional") add(c, r.query, "neighbour", (lat, lng) => distanceKm(lat, lng, r.lat, r.lng) <= r.km)
}
const isReal = (s: Sample) => /regional|misspelt|outside|large/.test(s.of)
const real = samples.filter(isReal).length
for (const group of ["foreign", "blank", "neighbour"]) { const these = samples.filter((s) => s.of === group); for (const s of these) s.w = (0.0667 * real) / these.length }

function fit(list: Sample[]) {
  const w = new Float64Array(keys.length)
  // Newton's method with a little pull towards zero.
  for (let round = 0; round < 25; round++) {
    const g = Array.from(w, (v) => -v * 0.5), h = keys.map((_, i) => keys.map((_, j) => (i === j ? 0.5 : 0)))
    for (const s of list) {
      const p = 1 / (1 + Math.exp(-s.x.reduce((sum, v, i) => sum + v * w[i], 0)))
      for (let i = 0; i < w.length; i++) { g[i] += s.w * (s.y - p) * s.x[i]; for (let j = 0; j < w.length; j++) h[i][j] += s.w * p * (1 - p) * s.x[i] * s.x[j] }
    }
    for (let i = 0; i < w.length; i++) for (let k = i + 1; k < w.length; k++) { const f = h[k][i] / h[i][i]; for (let j = i; j < w.length; j++) h[k][j] -= f * h[i][j]; g[k] -= f * g[i] }
    for (let i = w.length - 1; i >= 0; i--) { let v = g[i]; for (let j = i + 1; j < w.length; j++) v -= h[i][j] * g[j]; g[i] = v / h[i][i] }
    for (let i = 0; i < w.length; i++) w[i] += g[i]
  }
  return w
}
const chance = (s: Sample, w: Float64Array) => 1 / (1 + Math.exp(-s.x.reduce((sum, v, i) => sum + v * w[i], 0)))
const judged: { s: Sample; p: number }[] = []
for (let f = 0; f < 5; f++) { const w = fit(samples.filter((s) => s.fold !== f)); for (const s of samples) if (s.fold === f) judged.push({ s, p: chance(s, w) }) }
console.log("by fold, real searches only: how sure, how often right, how many")
for (const [from, to] of [[0, 0.1], [0.1, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.9], [0.9, 0.97], [0.97, 1.01]]) {
  const of = judged.filter(({ s, p }) => isReal(s) && p >= from && p < to)
  if (of.length) console.log(`  ${from}-${Math.min(to, 1)}: said ${(of.reduce((a, b) => a + b.p, 0) / of.length).toFixed(2)}, was ${(of.reduce((a, b) => a + b.s.y, 0) / of.length).toFixed(2)}, ${of.length}`)
}
for (const c of names) {
  const right = judged.filter(({ s }) => s.country === c && s.of === "regional" && s.y).map((j) => j.p).sort((a, b) => a - b), over = (of: string) => { const l = judged.filter(({ s }) => s.country === c && s.of === of && !s.y); return `${((100 * l.filter((j) => j.p > 0.5).length) / asked.get(c + of)!).toFixed(1)}%` }
  console.log(`  ${c}: right answers' lowest tenth ${right[Math.floor(right.length / 10)]?.toFixed(2)}; over 0.5: foreign ${over("foreign")}, blanks ${over("blank")}, neighbours ${over("neighbour")}`)
}
if (process.argv.includes("--show")) for (const c of names) console.log(c, judged.filter(({ s, p }) => s.country === c && !isReal(s) && !s.y && p > 0.5).filter((_, i) => i % 9 === 0).slice(0, 14).map(({ s, p }) => `${s.query} ${p.toFixed(2)}`).join(" | "))
const w = fit(samples)
console.log(`{ ${keys.map((k, i) => `${k}: ${w[i].toFixed(2)}`).join(", ")} }`)
