import { readFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
const read = (f: string) => readFileSync(new URL(`../../../data/train/${f}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const places = read("places.jsonl"), aliases = read("aliases.jsonl")
console.log(places.length, aliases.length)
const byId = new Map(places.map((p: any) => [p.id, p]))
const claim = new Map<string, any>()
for (const p of places) for (const s of new Set([p.name, p.ascii].map(fold))) if (!claim.has(s) || claim.get(s).population < p.population) claim.set(s, p)
const byPlace = new Map<any, string[]>()
for (const a of aliases) { const p = byId.get(a.id); byPlace.get(p)?.push(a.text) ?? byPlace.set(p, [a.text]) }
// claimant in population order
const sorted = [...places].sort((a: any, b: any) => b.population - a.population || a.id - b.id)
const full = new Map<string, any>()
for (const p of sorted) for (const s of new Set([p.name, p.ascii, ...(byPlace.get(p) ?? [])].map(fold))) if (s && !full.has(s)) full.set(s, p)
for (const latin of [true, false]) {
  const pool = aliases.map((a: any) => ({ p: byId.get(a.id), f: fold(a.text), t: a.text })).filter((a: any) => isLatin(a.t) === latin && full.get(a.f) === a.p && a.f.length >= 3)
  pool.sort((a: any, b: any) => b.p.population - a.p.population)
  const total = pool.reduce((s: number, a: any) => s + a.p.population + 1, 0)
  let c = 0, places_ = new Set(), marks = [1e3,3e3,1e4,2e4,3e4,5e4,7e4,1e5,1.5e5,2e5,3e5,4e5]
  console.log(latin ? "latin" : "other", pool.length)
  pool.forEach((a: any, i: number) => { c += a.p.population + 1; places_.add(a.p); if (marks.includes(i + 1)) console.log(i + 1, "places", places_.size, "minpop", a.p.population, "cover", (c / total).toFixed(4)) })
}
const nm = Buffer.from(places.map((p: any) => p.name).join("\n"))
console.log("names bytes", nm.length, "br", brotliCompressSync(nm).length)
console.log("name!=ascii", places.filter((p: any) => p.name !== p.ascii).length, "fold differs", places.filter((p: any) => fold(p.name) !== fold(p.ascii)).length)
console.log("pop0", places.filter((p: any) => p.population === 0).length)
const scripts: Record<string, [number, number]> = {}
for (const a of aliases) if (!isLatin(a.text)) { const m = ["Han","Hiragana","Katakana","Cyrillic","Arabic","Hangul","Hebrew","Greek","Devanagari","Thai","Armenian","Georgian","Tamil","Bengali"].find((s) => new RegExp(`\\p{Script=${s}}`, "u").test(a.text)) ?? "rest"; const v = scripts[m] ??= [0, 0]; v[0]++; v[1] += byId.get(a.id).population }
const tot = Object.values(scripts).reduce((s, v) => s + v[1], 0)
for (const [k, v] of Object.entries(scripts).sort((a, b) => b[1][1] - a[1][1])) console.log(k, v[0], (v[1] / tot).toFixed(3))
