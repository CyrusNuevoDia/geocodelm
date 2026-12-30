// node models/countries/engine/fit.ts [packs=datasets/packs/engine/dist] [each=60] > prints the numbers for weights.ts
//
// RANK: a softmax over each tuning search's candidates, pushed towards the right ones. SURE: a logistic curve for "the first one is right", on the same
// searches asked of their own country's pack and of others, where nearly every answer is wrong. Five folds by place give the scores to believe.
// The searches are the tuning half of evals/countries/test, at most `each` of a kind in a country, without the countries that have the Asian reader.
import { existsSync, readFileSync } from "node:fs"
import { distanceKm } from "../../../evals/places.ts"
import { isHeld, placeOf, rows, type Row } from "../../../evals/countries/test/rows.ts"
import { FEATURES, openReader } from "./index.ts"
import { RANK } from "./weights.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const folder = option("packs", "datasets/packs/engine/dist")
type Reader = ReturnType<typeof openReader>
const packs = new Map<string, Reader | null>()
const packOf = (country: string) => {
  if (packs.has(country)) return packs.get(country)!
  const path = `${folder}/${country}.bin`
  const file = !["CN", "HK", "JP", "KR", "MO", "TW"].includes(country) && existsSync(path) && readFileSync(path)
  return packs.set(country, file ? openReader(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer) : null).get(country)!
}

const kindOf = (r: Row) => `${r.group}|${rowsIn.get(r.country)! > 400 ? r.country : ""}|${r.kind}`
const mine = rows.filter((r) => !isHeld(r) && packOf(r.country))
const rowsIn = new Map<string, number>()
for (const r of mine) rowsIn.set(r.country, (rowsIn.get(r.country) ?? 0) + 1)
const count = new Map<string, number>()
const tuning = mine.filter((r) => {
  const n = (count.get(kindOf(r)) ?? 0) + 1
  if (n > +option("each", "60")) return false
  count.set(kindOf(r), n)
  return true
})
const folds = new Map<string, number>()
const foldOf = (r: Row) => folds.get(placeOf(r)) ?? folds.set(placeOf(r), folds.size % 5).get(placeOf(r))!

const SIZE = FEATURES.length
type Example = { row: Row; fold: number; weight: number; x: Float64Array; right: boolean[] }
const examples: Example[] = tuning.map((row) => {
  const found = packOf(row.country)!.explain(row.query, 40)
  return { row, fold: foldOf(row), weight: 1 / Math.sqrt(count.get(kindOf(row))!), x: Float64Array.from(found.flatMap((c) => c.features)), right: found.map((c) => distanceKm(c.lat, c.lng, row.lat, row.lng) <= row.km) }
})

function scoreAll(e: Example, w: ArrayLike<number>, to: Float64Array) {
  for (let c = 0; c < e.right.length; c++) {
    let sum = 0
    for (let i = 0; i < SIZE; i++) sum += e.x[c * SIZE + i] * w[i]
    to[c] = sum
  }
}
const scores = new Float64Array(64)

function fitRank(of: Example[], start: number[], rounds = 400) {
  const useful = of.filter((e) => e.right.some(Boolean) && e.right.some((r) => !r))
  const w = Float64Array.from(start)
  const [m, v] = [new Float64Array(SIZE), new Float64Array(SIZE)]
  const total = useful.reduce((a, e) => a + e.weight, 0)
  for (let round = 1; round <= rounds; round++) {
    const slope = new Float64Array(SIZE)
    for (const e of useful) {
      scoreAll(e, w, scores)
      let top = -Infinity
      for (let c = 0; c < e.right.length; c++) top = Math.max(top, scores[c])
      let [sum, good] = [0, 1e-300]
      for (let c = 0; c < e.right.length; c++) {
        scores[c] = Math.exp(scores[c] - top)
        sum += scores[c]
        if (e.right[c]) good += scores[c]
      }
      for (let c = 0; c < e.right.length; c++) {
        const pull = (scores[c] / sum - (e.right[c] ? scores[c] / good : 0)) * e.weight
        if (Math.abs(pull) > 1e-7) for (let i = 0; i < SIZE; i++) slope[i] += pull * e.x[c * SIZE + i]
      }
    }
    for (let i = 0; i < SIZE; i++) {
      const g = slope[i] / total + 0.0003 * w[i]
      m[i] = 0.9 * m[i] + 0.1 * g
      v[i] = 0.99 * v[i] + 0.01 * g * g
      w[i] -= ((0.1 * (m[i] / (1 - 0.9 ** round))) / (Math.sqrt(v[i] / (1 - 0.99 ** round)) + 1e-9)) * Math.min(1, (3 * (rounds - round)) / rounds)
    }
  }
  return [...w]
}

const first = (e: Example, w: number[]) => {
  scoreAll(e, w, scores)
  let at = 0
  for (let c = 1; c < e.right.length; c++) if (scores[c] > scores[at]) at = c
  return !!e.right[at]
}
/** Mean over kinds, for each group or, where there are many rows, each country. */
const show = (label: string, right: Map<Example, boolean>) => {
  const kinds = new Map<string, Map<string, boolean[]>>()
  for (const [e, r] of right) {
    const [group, country, kind] = kindOf(e.row).split("|")
    const place = country || `other ${group}`
    const of = kinds.get(place) ?? kinds.set(place, new Map()).get(place)!
    of.get(kind)?.push(r) ?? of.set(kind, [r])
  }
  const means = [...kinds].map(([place, k]) => [place, (100 * [...k.values()].reduce((a, v) => a + v.filter(Boolean).length / v.length, 0)) / k.size] as const)
  console.error(label.padEnd(20), means.map(([g, s]) => `${g} ${s.toFixed(1)}`).join("  "), " mean", (means.reduce((a, [, s]) => a + s, 0) / means.length).toFixed(2))
}
console.error(`${examples.length} searches`)
show("in the candidates", new Map(examples.map((e) => [e, e.right.some(Boolean)])))
show("now", new Map(examples.map((e) => [e, first(e, RANK)])))
const crossed = new Map<Example, boolean>()
for (let fold = 0; fold < 5; fold++) {
  const w = fitRank(examples.filter((e) => e.fold !== fold), RANK)
  for (const e of examples) if (e.fold === fold) crossed.set(e, first(e, w))
}
show("fitted, five folds", crossed)
const rank = fitRank(examples, RANK).map((x) => +x.toFixed(3))
show("fitted on all", new Map(examples.map((e) => [e, first(e, rank)])))
console.error(Object.fromEntries(FEATURES.map((f, i) => [f, rank[i]])))
console.log(`export const RANK = [${rank.join(", ")}]`)

if (process.argv.includes("sure")) {
  RANK.splice(0, SIZE, ...rank) // the readers use this same list
  const countries = [...new Set(tuning.map((r) => r.country))]
  type Case = { x: number[]; right: number; weight: number; own: boolean; fold: number }
  const cases: Case[] = []
  let silent = 0
  tuning.forEach((row, n) => {
    const others = Array.from({ length: 2 }, (_, i) => countries[(n * 7 + i * 13 + 5) % countries.length]).filter((c) => c !== row.country)
    for (const country of [row.country, ...new Set(others)]) {
      const own = country === row.country
      const [top] = packOf(country)!.explain(row.query, 20)
      if (!top) {
        if (!own) silent++
        continue
      }
      const right = distanceKm(top.lat, top.lng, row.lat, row.lng) <= row.km
      cases.push({ x: top.sure, right: +right, weight: own ? 1 : 0.4, own, fold: foldOf(row) })
    }
  })
  const chance = (x: number[], w: ArrayLike<number>) => {
    let sum = w[0]
    for (let i = 0; i < x.length; i++) sum += x[i] * w[i + 1]
    return 1 / (1 + Math.exp(-sum))
  }
  const fitSure = (of: Case[]) => {
    const w = new Float64Array(of[0].x.length + 1)
    const [m, v] = [new Float64Array(w.length), new Float64Array(w.length)]
    const total = of.reduce((a, c) => a + c.weight, 0)
    for (let round = 1; round <= 800; round++) {
      const slope = new Float64Array(w.length)
      for (const { x, right, weight } of of) {
        const pull = (chance(x, w) - right) * weight
        slope[0] += pull
        for (let i = 0; i < x.length; i++) slope[i + 1] += pull * x[i]
      }
      for (let i = 0; i < w.length; i++) {
        const g = slope[i] / total + (i ? 0.0002 * w[i] : 0)
        m[i] = 0.9 * m[i] + 0.1 * g
        v[i] = 0.99 * v[i] + 0.01 * g * g
        w[i] -= (0.08 * (m[i] / (1 - 0.9 ** round))) / (Math.sqrt(v[i] / (1 - 0.99 ** round)) + 1e-9)
      }
    }
    return [...w]
  }
  const said = new Map<Case, number>()
  for (let fold = 0; fold < 5; fold++) {
    const w = fitSure(cases.filter((c) => c.fold !== fold))
    for (const c of cases) if (c.fold === fold) said.set(c, chance(c.x, w))
  }
  for (const own of [true, false]) {
    const of = cases.filter((c) => c.own === own)
    console.error(own ? "own country: said, right, searches" : `other countries (${silent} more had no answer)`)
    for (let bin = 0; bin < 10; bin++) {
      const these = of.filter((c) => Math.min(9, Math.floor(said.get(c)! * 10)) === bin)
      if (these.length) console.error(`  ${bin / 10} to ${(bin + 1) / 10}   ${(these.reduce((a, c) => a + said.get(c)!, 0) / these.length).toFixed(2)}  ${(these.reduce((a, c) => a + c.right, 0) / these.length).toFixed(2)}  ${these.length}`)
    }
  }
  const w = fitSure(cases).map((x) => +x.toFixed(3))
  console.log(`export const SURE = { bias: ${w[0]}, weights: [${w.slice(1).join(", ")}] }`)
}
