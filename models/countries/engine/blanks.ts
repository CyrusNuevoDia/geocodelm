// node models/countries/engine/blanks.ts [folder=models/countries/dist] [ISO...] : how sure packs are of texts that name no place, on the tuning half of evals/forward/blanks*.json
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { fold } from "../../../evals/noise.ts"
import { openPack } from "./index.ts"

const [folder = "models/countries/dist", ...asked] = process.argv.slice(2)
const countries = asked.length ? asked : ["US", "GB", "FR", "DE", "ES", "IT", "MX", "BR", "IN", "ID", "RU", "CN", "JP", "NG", "ZA", "AE"]
// The same split as evals/forward/blanks.ts, which can't be imported without running it.
const isHeld = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1
const texts = ["blanks.json", "blanks-more.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`../../../evals/forward/${f}`, import.meta.url), "utf8")).nonplaces as { text: string }[]).map((b) => b.text).filter((t) => !isHeld(t))
console.log(`${texts.length} texts that name no place, share answered with at least this confidence\n      any    0.5    0.9   examples at 0.9 or more`)
for (const country of countries.filter((c) => existsSync(`${folder}/${c}.bin`))) {
  const file = readFileSync(`${folder}/${country}.bin`)
  const pack = openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
  const hits = texts.map((text) => ({ text, hit: pack.find(text, 1)[0] })).filter((h) => h.hit)
  const share = (least: number) => `${((100 * hits.filter((h) => h.hit.confidence >= least).length) / texts.length).toFixed(1)}%`.padStart(7)
  console.log(`${country} ${share(0)}${share(0.5)}${share(0.9)}   ${hits.filter((h) => h.hit.confidence >= 0.9).slice(0, 4).map((h) => `${JSON.stringify(h.text)} -> ${h.hit.name}`).join("; ")}`)
}
