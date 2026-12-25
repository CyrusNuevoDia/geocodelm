// Asks each tuning search whole, and again without its first one and two comma parts, and saves all three answers.
// node cloud/try/parts.ts <typed|searches|addresses> <given|open>
import { readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { fold } from "../../bench/noise.ts"
import { distanceKm } from "../../bench/places.ts"
import * as cases from "../../bench/cases.ts"
import { geocode } from "../../packs/join/index.ts"
const [set, mode] = process.argv.slice(2)
type Row = { query: string; country: string; ok: (h: any) => boolean }
const lines = (f: string) => readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l))
const near = (r: any) => (h: any) => !!h && distanceKm(h.lat, h.lng, (r.truth ?? r).lat, (r.truth ?? r).lng) <= ((r.truth ?? r).km ?? 25)
let rows: Row[] = []
if (set === "typed") rows = lines("data/world/addresses-tuning.jsonl").map((r) => ({ query: r.query, country: r.country, ok: near(r) }))
if (set === "addresses") rows = lines("data/addresses/tuning.jsonl").filter((_, i) => i % 5 === 0).map((r) => ({ query: r.query ?? r.text, country: r.country, ok: near(r) }))
if (set === "blanks") rows = ["blanks", "blanks-more"].flatMap((f) => JSON.parse(readFileSync(`bench/${f}.json`, "utf8")).nonplaces).filter((r: any) => r.text.includes(",") && createHash("sha256").update(`blanks:${fold(r.text) || r.text}`).digest()[0] % 2 === 0).map((r: any) => ({ query: r.text, country: "", ok: () => false }))
if (set === "searches") rows = (cases as any).moreCases().filter((c: any) => c.query.includes(",") && !cases.isHeld(c.query)).filter((_: any, i: number) => i % 2 === 0).map((c: any) => ({ query: c.query, country: c.country, ok: near(c) }))
const out = []
for (const r of rows) {
  const options = mode === "given" && r.country ? { country: r.country } : {}
  const parts = r.query.split(/\s*[,،、，;]\s*/).filter(Boolean)
  const row: any = { q: r.query, c: r.country, a: [] }
  for (const cut of [0, 1, 2]) {
    const text = cut ? parts.slice(cut).join(", ") : r.query
    if (cut && (!text || parts.length <= cut)) break
    const h = await geocode(text, options)
    row.a.push(h ? [h.confidence, h.region === null ? 1 : 0, r.ok(h) ? 1 : 0, h.name, h.country] : null)
  }
  out.push(JSON.stringify(row))
}
writeFileSync(`data/world/parts-${set}-${mode}.jsonl`, out.join("\n"))
console.log(set, mode, rows.length)
