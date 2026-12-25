// node extras/postcodes/score/joint.ts <data file> [forward package]   Tuning half only.
//
// Asks a forward package and this module the same searches, and counts who is right, together and apart.
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { brotliDecompressSync } from "node:zlib"
import { distanceKm } from "../../../bench/places.ts"
import { work, type Case } from "../test/files.ts"
import { settle, type Postcode } from "../src/index.ts"

const [data, folder = "forward/both/10mb"] = process.argv.slice(2)
process.env.TOWNS = folder
const { open } = await import("./beside.ts")
const postcodes = open(new Uint8Array(brotliDecompressSync(readFileSync(data))))
const forward = await (await import(resolve(folder, "dist/index.js"))).open()
const cases: Case[] = readFileSync(`${work}/tuning.jsonl`, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
type Hit = { lat: number; lng: number; country: string; confidence: number } | null | undefined
const right = (hit: Hit, c: Case) => !!hit && hit.country === c.uses[0].country && c.uses[0].points.some((p) => distanceKm(hit.lat, hit.lng, ...p) <= 25)
const pct = (n: number, of: number) => `${((100 * n) / Math.max(1, of)).toFixed(1)}`.padStart(6)

type Row = { c: Case; town: Hit; rest: Hit; list: Postcode[]; joined: Postcode[]; once: Postcode[] }
const rows: Row[] = []
for (const c of cases) {
  if (c.options || !/address|code and town|known|beside other|no code: (?!fits)/.test(c.kind)) continue
  const list = postcodes.find(c.text)
  const town = forward.forward(c.text) as Hit
  const without = list.length ? `${c.text.slice(0, list[0].start)} ${c.text.slice(list[0].end)}`.replace(/\s+/g, " ").trim() : c.text
  const rest = list.length && /\p{L}/u.test(without) ? (forward.forward(without) as Hit) : list.length ? null : town
  rows.push({ c, town, rest, list, joined: rest ? settle(list, rest) : list, once: town ? settle(list, town) : list })
}
console.log(`${folder}, right within 25 km and in the right country, %`)
console.log("kind".padEnd(40), "cases  town search, whole text | town search, code cut out | postcodes | settled | settled with the whole text's town")
for (const kind of new Set(rows.map((r) => r.c.kind))) {
  const of = rows.filter((r) => r.c.kind === kind && r.c.uses.length && r.c.uses[0].points.length)
  if (!of.length) continue
  const share = (f: (r: Row) => boolean) => pct(of.filter(f).length, of.length)
  console.log(kind.padEnd(40), String(of.length).padStart(5), share((r) => right(r.town, r.c)), share((r) => right(r.rest, r.c)), share((r) => right(r.list[0], r.c)), share((r) => right(r.joined[0] ?? r.town, r.c)), share((r) => right(r.once[0] ?? r.town, r.c)))
}
const both = rows.filter((r) => r.c.uses[0]?.points.length && r.list.length && r.rest)
const agree = both.filter((r) => r.list.some((a) => distanceKm(a.lat, a.lng, r.rest!.lat, r.rest!.lng) <= 60))
console.log(`\nBoth answer: ${both.length}. Some reading lies within 60 km of the town: ${agree.length}, and that reading is right in ${pct(agree.filter((r) => right(r.joined[0], r.c)).length, agree.length)}%`)
console.log("That reading wasn't the first in", agree.filter((r) => r.joined[0].country !== r.list[0].country || distanceKm(r.joined[0].lat, r.joined[0].lng, r.list[0].lat, r.list[0].lng) > 1).length)
const off = (hit: Hit, c: Case) => Math.min(...c.uses[0].points.map((p) => distanceKm(hit!.lat, hit!.lng, ...p)))
for (const km of [2, 5, 10]) console.log(`There, within ${km} km of the code: the postcode's point ${pct(agree.filter((r) => off(r.joined[0], r.c) <= km).length, agree.length)}%, the town's ${pct(agree.filter((r) => off(r.rest, r.c) <= km).length, agree.length)}%`)
const apart = both.filter((r) => !agree.includes(r))
console.log(`No reading near the town: ${apart.length}. By confidence:`)
for (const [name, of] of [["postcode", (r: Row) => r.list[0]], ["town", (r: Row) => r.rest]] as [string, (r: Row) => Hit][])
  for (const [low, high] of [[0, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.9], [0.9, 1.01]]) {
    const some = apart.filter((r) => of(r)!.confidence >= low && of(r)!.confidence < high)
    if (some.length) console.log(`  ${name} says ${low} to ${Math.min(1, high)}: ${some.length}, postcode right ${pct(some.filter((r) => right(r.list[0], r.c)).length, some.length)}, town right ${pct(some.filter((r) => right(r.rest, r.c)).length, some.length)}`)
  }
console.log("\nThe first postcode answer by its own confidence, all these kinds:")
for (const [low, high] of [[0, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.9], [0.9, 0.97], [0.97, 1.01]]) {
  const some = rows.filter((r) => r.list.length && r.list[0].confidence >= low && r.list[0].confidence < high)
  console.log(`  ${low} to ${Math.min(1, high)}: ${some.length} answers, ${pct(some.filter((r) => r.c.uses.length && (!r.c.uses[0].points.length || right(r.list[0], r.c))).length, some.length)} right`)
}
const quiet = rows.filter((r) => !r.c.uses.length)
console.log(`\nText without a code: ${quiet.length}. The town search answers ${quiet.filter((r) => r.town && r.town.confidence > 0.5).length} above 0.5, postcodes ${quiet.filter((r) => r.list.length).length}`)
for (const r of apart.slice(0, 25)) console.log(`  ${r.c.text} | ${r.list[0].name}, ${r.list[0].country} ${r.list[0].confidence} | town ${JSON.stringify(r.rest)?.slice(0, 120)} | wanted ${r.c.uses[0].names[0]}`)
