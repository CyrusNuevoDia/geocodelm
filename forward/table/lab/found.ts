// How often does a package without aliases find a place by an alias anyway? Prints the rate by how far the alias is from the name.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../../bench/places.ts"
import { difference, fold, isForeign, romanise } from "../src/text.ts"
const read = (f: string) => readFileSync(new URL(`../../../data/train/${f}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const cn = JSON.parse(readFileSync(new URL("cn.json", import.meta.url), "utf8"))
const places = new Map(read("places.jsonl").map((p) => [p.id, p]))
const { open } = await import("../2mb/dist/index.js")
const { forward } = await open()
let seed = 7
const next = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff)
const aliases = read("aliases.jsonl")
const rows: any[] = []
while (rows.length < 5000) {
  const a = aliases[Math.floor(next() * aliases.length)]
  const p = places.get(a.id)
  if (next() > ((p.population + 1000) / 1e6) ** 0.4) continue
  const key = romanise(a.text, (h) => cn[h] ?? "")
  const name = fold(p.ascii)
  if (!key || key === name) continue
  const hit = forward(a.text)
  const near = !!hit && distanceKm(hit.lat, hit.lng, p.lat, p.lng) <= 25
  rows.push({ foreign: isForeign(a.text), d: difference(key, name) / Math.max(key.length, name.length), pop: p.population, found: near && hit.confidence > 0.4, near })
}
const rate = (rs: any[]) => `${rs.length ? ((100 * rs.filter((r) => r.found).length) / rs.length).toFixed(0) : "-"}% (${rs.length})`
for (const foreign of [false, true]) for (const [lo, hi] of [[0, .1], [.1, .2], [.2, .3], [.3, .4], [.4, .5], [.5, .6], [.6, .8], [.8, 2]]) {
  const rs = rows.filter((r) => r.foreign === foreign && r.d >= lo && r.d < hi)
  console.log(foreign ? "foreign" : "latin", lo, "-", hi, rate(rs), "| pop<20k", rate(rs.filter((r) => r.pop < 2e4)), "20k-200k", rate(rs.filter((r) => r.pop >= 2e4 && r.pop < 2e5)), "bigger", rate(rs.filter((r) => r.pop >= 2e5)))
}
