// node models/countries/rules/english/reach.ts [AU,CA,...]
//
// Which searches of the tuning half no pack could get right from its names, because nothing in GeoNames' settlements, areas and postcodes that
// lies close enough to the answer is named in the search. Class L (localities, reserves, parks) is listed apart, since packs leave it out.
import { existsSync, readFileSync } from "node:fs"
import { distanceKm } from "../../../../evals/places.ts"
import { searches } from "./searches.ts"
import { folder } from "../../engine/fold.ts"
import { rules } from "./index.ts"

const DATA = new URL("../../../../datasets/packs/english/", import.meta.url)
const lines = (file: string) => (existsSync(new URL(file, DATA)) ? readFileSync(new URL(file, DATA), "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : [])
const tuning = searches(false)

for (const country of (process.argv[2] ?? "AU,CA,GB,IE,NZ").split(",")) {
  const { name, search } = folder(rules[country])
  const joined = (n: string) => name(n).replace(/[ ,]/g, "")
  const at = new Map<string, { lat: number; lng: number; type: string }[]>()
  const put = (n: string, p: { lat: number; lng: number; type: string }) => { const k = joined(n); if (k) at.get(k)?.push(p) ?? at.set(k, [p]) }
  for (const c of lines(`places-${country}.tsv`)) {
    if (/^PPL[QWH]|^PPLCH|H$/.test(c[7])) continue
    const p = { lat: +c[4], lng: +c[5], type: c[6] === "L" ? "L" : c[6] === "A" && !/^ADM[1-4]$/.test(c[7]) ? c[7] : c[6] }
    for (const n of new Set([c[1], c[2], ...c[3].split(",")])) put(n, p)
  }
  for (const c of lines(`postcodes-${country}.tsv`)) for (const n of [c[1], c[2], ...c[2].split(/[(),/]/)]) put(n, { lat: +c[9], lng: +c[10], type: "Z" })
  const mine = tuning.filter((r) => r.country === country)
  const lost: string[] = []
  const kinds = new Map<string, [number, number]>()
  for (const r of mine) {
    const words = search(r.query).split(/[ ,]+/)
    const types = new Set<string>()
    for (let i = 0; i < words.length; i++) for (let j = i + 1; j <= Math.min(words.length, i + 6); j++)
      for (const p of at.get(words.slice(i, j).join("")) ?? []) if (distanceKm(p.lat, p.lng, r.lat, r.lng) <= r.km) types.add(p.type)
    const reached = ["A", "P", "Z"].some((t) => types.has(t))
    const tally = kinds.get(r.kind) ?? kinds.set(r.kind, [0, 0]).get(r.kind)!
    tally[1]++
    if (reached) tally[0]++
    else lost.push(`    ${r.kind}: ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)}) ${types.size ? `only in ${[...types]}` : ""}`)
  }
  const all = [...kinds.values()].reduce((a, k) => [a[0] + k[0], a[1] + k[1]], [0, 0])
  console.log(`\n${country}: ${all[0]} of ${all[1]} in reach. ${[...kinds].filter(([, k]) => k[0] < k[1]).map(([n, k]) => `${n} ${k[0]}/${k[1]}`).join(", ")}`)
  if (country !== "US") console.log(lost.join("\n"))
}
