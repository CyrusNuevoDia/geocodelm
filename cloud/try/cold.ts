// node cloud/try/cold.ts   Whether an answer depends on what was asked before: every 40th tuning row, and more of the USA, India and Russia, asked in two orders and a few dozen by a geocoder that has loaded nothing yet.
import { readFileSync } from "node:fs"
import { geocode } from "../../packs/join/index.ts"
const rows = ["lookups-tuning", "sights-town-tuning", "addresses-tuning"].flatMap((f) => readFileSync(`data/world/${f}.jsonl`, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)))
  .filter((r, i) => i % (["US", "IN", "RU"].includes(r.country) ? 8 : 60) === 0)
const ask = async (list: any[]) => { const out = new Map<string, string>(); for (const r of list) for (const o of [{}, r.country ? { country: r.country } : {}]) out.set(r.query + JSON.stringify(o), JSON.stringify(await geocode(r.query, o).catch((e) => String(e)))); return out }
const a = await ask(rows), b = await ask(rows.toReversed())
const differ = [...a].filter(([k, v]) => b.get(k) !== v)
console.log(`${a.size} searches, ${differ.length} answered differently in the other order`)
for (const [k, v] of differ.slice(0, 5)) console.log(k, v, b.get(k))
const few = rows.filter((_, i) => i % 12 === 0), cold: string[] = []
for (const r of few) {
  const fresh = await import(`../../packs/join/index.ts?${r.query.length}-${cold.length}-${Math.random()}`)
  for (const o of [{}, r.country ? { country: r.country } : {}]) cold.push(JSON.stringify(await fresh.geocode(r.query, o).catch((e: unknown) => String(e))) === a.get(r.query + JSON.stringify(o)) ? "" : r.query)
}
console.log(`${cold.length} asked of a new geocoder, ${cold.filter(Boolean).length} answered differently: ${cold.filter(Boolean).slice(0, 8).join(" | ")}`)
