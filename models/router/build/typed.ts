// node models/router/build/typed.ts <shard> <count> : training searches from addresses that people typed into two public registers (evals/world/addresses.py).
// Writes datasets/packs/router/train-typed/<shard>.{bin,len,lab}, as searches.ts does. No town that the world test asks for is among them.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { random, typo } from "../../../evals/noise.ts"
import { features, openKnown } from "../src/text.ts"

const [shard, count] = process.argv.slice(2)
const next = random(`typed ${shard}`)
const chance = (p: number) => next() < p
const pick = <T>(list: T[]): T => list[Math.floor(next() * list.length)]
const D = "datasets/packs/router"
const codes = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t")[0]).sort()
const idOf = new Map(codes.map((c, i) => [c, i + 1]))
type Line = [country: string, parts: [name: string, city: string, state: string, postcode: string, country: string]]
const lines: Line[] = readFileSync("datasets/world/pool.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const byCountry = [...Map.groupBy(lines, (l) => l[0]).values()]
// A country counts as the square root of its lines, or the USA would be a fifth of everything.
const ends: number[] = []
for (const list of byCountry) ends.push((ends.at(-1) ?? 0) + Math.sqrt(list.length))

function search(): [string, string] {
  const at = next() * ends.at(-1)!
  const [code, [name, city, state, postcode, country]] = pick(byCountry[ends.findIndex((e) => at < e)])
  const town = postcode && chance(0.4) ? (chance(0.7) ? `${postcode} ${city}` : `${city} ${postcode}`) : city
  const parts = [chance(0.8) ? name : "", town, chance(0.35) ? state : "", chance(0.12) ? country : ""].filter(Boolean)
  let text = parts.join(chance(0.85) ? ", " : " ")
  if (chance(0.25)) text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
  if (chance(0.05) && text.length > 4) text = typo(text, next)
  return [code, chance(0.3) ? text.toLowerCase() : text]
}
const total = +count, known = openKnown(readFileSync(`${D}/known-0.bin`))
const found: Uint32Array[] = [], lengths = new Uint8Array(total), labels = new Uint16Array(total)
for (let i = 0; i < total; i++) {
  const [country, text] = search(), f = Uint32Array.from(features(text, known))
  found.push(f); lengths[i] = f.length; labels[i] = idOf.get(country)!
}
const all = new Uint32Array(found.reduce((n, f) => n + f.length, 0))
let used = 0
for (const f of found) { all.set(f, used); used += f.length }
mkdirSync(`${D}/train-typed`, { recursive: true })
writeFileSync(`${D}/train-typed/${shard}.bin`, new Uint8Array(all.buffer))
writeFileSync(`${D}/train-typed/${shard}.len`, lengths)
writeFileSync(`${D}/train-typed/${shard}.lab`, new Uint8Array(labels.buffer))
if (shard === "0") console.log(byCountry.length, "countries;", Array.from({ length: 12 }, () => search().join(": ")).join(" | "))
