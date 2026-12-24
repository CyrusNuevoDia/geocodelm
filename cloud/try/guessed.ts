// What would storing the guessed other names (data/weights/names.tsv) do for the combined package? Dev only.
import { readFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { distanceKm } from "../../bench/places.ts"
import { fold } from "../../bench/noise.ts"
const SHARDS = 8, shard = process.argv[2]
const lines = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8").trimEnd().split("\n")
type Out = { kind: string; sample: string; own: boolean; sure: number; guess: Record<string, boolean | null>; text: string }
if (shard === undefined) {
  const parts = await Promise.all(Array.from({ length: SHARDS }, (_, i) => new Promise<Out[]>((done) => { let text = ""; const p = spawn(process.execPath, ["--max-old-space-size=5000", import.meta.filename, String(i)], { stdio: ["ignore", "pipe", "inherit"] }); p.stdout.on("data", (d) => (text += d)); p.on("exit", () => done(JSON.parse(text))) })))
  const rows = parts.flat(), kinds = [...new Set(rows.map((r) => r.kind))]
  const percent = (r: Out[], f: (r: Out) => boolean) => +(100 * r.filter(f).length / r.length).toFixed(1)
  for (const least of ["1", "2", "3"]) {
    const table: Record<string, any> = {}
    for (const kind of kinds) for (const sample of new Set(rows.filter((r) => r.kind === kind).map((r) => r.sample))) {
      const part = rows.filter((r) => r.kind === kind && r.sample === sample), row: Record<string, number> = { "a guess exists": percent(part, (r) => r.guess[least] !== null), "guess right": percent(part, (r) => r.guess[least] === true) }
      const pick = (limit: number) => (r: Out) => r.guess[least] !== null && r.sure < limit ? kind === "fake" ? true : r.guess[least]! : kind === "fake" ? r.sure > 0.3 : r.own
      row[kind === "fake" ? "answered now" : "right now"] = percent(part, pick(-1))
      for (const limit of [0.3, 0.6, 0.9, 2]) row[`guess if below ${limit}`] = percent(part, pick(limit))
      table[`${kind} ${sample ?? ""}`] = row
    }
    console.log(`names written ${least} times or more, or romanised`); console.table(table)
  }
  process.exit()
}
const places = new Map(lines("data/train/places.jsonl").map((l) => { const p = JSON.parse(l); return [p.id, p] }))
const known = new Set<string>(lines("data/train/aliases.jsonl").map((l) => fold(JSON.parse(l).text)))
for (const p of places.values()) known.add(fold(p.name)), known.add(fold(p.ascii))
// One place per guessed name: the likeliest by times written, then by population. A name some place really has is left out.
const best: Record<string, Map<string, any>> = { 1: new Map(), 2: new Map(), 3: new Map() }
let clash = 0, count = 0
for (const l of lines("data/weights/names.tsv")) {
  const [id, times, roman, text] = l.split("\t"), p = places.get(+id), key = fold(text ?? ""); if (!p || !key) continue
  count++; if (known.has(key)) { clash++; continue }
  const worth = (+times + +roman) * Math.log(p.population + 10)
  for (const least of [1, 2, 3]) { if (+times < least && roman !== "1") continue; const m = best[least], old = m.get(key); if (!old || old.worth < worth) m.set(key, { ...p, worth }) }
}
if (shard === "0") console.error(count, "guessed names,", clash, "already a real name of some place;", Object.entries(best).map(([k, m]) => `${k}: ${m.size}`).join(", "))
const { open } = await import("../../forward/both/10mb/dist/index.js"), g = await open()
const ask = (t: string) => (g.geocode ?? g.forward)(t)
const rows = lines("data/bench/dev.jsonl").map((l) => JSON.parse(l)).filter((r) => r.kind !== "reverse").filter((_, i) => i % SHARDS === +shard)
process.stdout.write(JSON.stringify(rows.map((r) => {
  const near = (h: any) => !!h && r.lat !== undefined && distanceKm(h.lat, h.lng, r.lat, r.lng) <= 25, h = ask(r.query), key = fold(r.query)
  return { kind: r.kind, sample: r.sample, own: near(h), sure: h?.confidence ?? 0, text: r.query, guess: Object.fromEntries([1, 2, 3].map((n) => { const p = best[n].get(key); return [n, p ? near(p) : null] })) }
})))
