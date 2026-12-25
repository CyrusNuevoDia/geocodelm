import { readFileSync } from "node:fs"
import { channel, type Match, type Lexicon } from "../src/search.ts"
import { scriptOf } from "../src/channel.ts"
import { typoRules } from "../src/typo.ts"
import { distanceKm } from "../../../bench/places.ts"
import { places, plainForms, train } from "./common.ts"
export const ok = (i: number, j: number) => distanceKm(places[i].lat, places[i].lng, places[j].lat, places[j].lng) <= 25
export function open(file: string) {
  const { K, prior, rules } = JSON.parse(readFileSync(file, "utf8"))
  const cn = JSON.parse(readFileSync("lab/cn.json", "utf8")), jp = JSON.parse(readFileSync("lab/jp.json", "utf8"))
  const read = (s: string, t: Record<string, string>) => [...s].map((c) => t[c] ?? (/\p{Script=Han}/u.test(c) ? "?" : c)).join("")
  const TYPO = 15 + K
  const engine = channel(new WebAssembly.Module(readFileSync("src/search.wasm")), [...rules, ...typoRules(TYPO)], TYPO + 1)
  /** [letters, channel, extra bits, prior: 0 for aliases, 1 for typos] */
  const views = (s: string): [string, number, number, number][] => {
    const script = scriptOf(s)
    if (script === 12) return [[read(s, cn), 12, 0.5, 0], [read(s, jp), 14, 2, 0]]
    if (script === 0) return [...Array.from({ length: K }, (_, k) => [s, 15 + k, prior[15 + k], 0] as [string, number, number, number]), [s, TYPO, 0, 1]]
    return [[s, script, 0, 0]]
  }
  return { engine, views, TYPO }
}
export const known = new Float64Array(places.length)
for (const a of train) known[a.i]++
export type Forms = { f: string[]; o: number[] }
export function formSet(top: number, keep = (s: string, raw: string, i: number) => true) {
  const forms: Set<string>[] = plainForms.map((f) => new Set(f))
  let extra = 0, bytes = 0
  if (top) for (const a of train) if (a.latin && a.i < top) { const s = a.s.replace(/[^a-z ]/g, ""); if (s.length > 2 && !forms[a.i].has(s) && keep(s, a.text, a.i)) { forms[a.i].add(s); extra++; bytes += s.length + 1 } }
  return { forms, extra, bytes }
}

const total = Math.log2(places.reduce((s, p) => s + p.population, 0)), totalKnown = Math.log2(places.reduce((s, p, i) => s + p.population * known[i], 0))
/** Bits of surprise that a query is about place i: as an alias (more names, more likely) or as a typo. */
export const priors = (al = 1, be = 1) => [
  (i: number) => Math.max(0, totalKnown - 24.6 * (1 - al) - 6 * (1 - be) - al * Math.log2(places[i].population + 100) - be * Math.log2(known[i] + 0.3)),
  (i: number) => Math.max(0, total - Math.log2(places[i].population + 100)),
]
