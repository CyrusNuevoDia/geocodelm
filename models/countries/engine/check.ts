// node models/countries/engine/check.ts [folder=models/countries/dist] : every pack opens, fits, and finds its country's capital and largest cities
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { distanceKm, loadPlaces } from "../../../evals/places.ts"
import { openPack } from "./index.ts"

const folder = process.argv[2] ?? "models/countries/dist"
const towns = new Map<string, ReturnType<typeof loadPlaces>>()
for (const p of loadPlaces()) towns.get(p.country)?.push(p) ?? towns.set(p.country, [p])
const every = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t")[0])
const missing = every.filter((c) => !existsSync(`${folder}/${c}.bin`))
console.log(`${every.length - missing.length} of ${every.length} countries have a pack. Missing: ${missing.join(" ") || "none"}`)
let [asked, right, bytes, heavy] = [0, 0, 0, 0]
const poor: string[] = []
for (const file of readdirSync(folder).filter((f) => /^[A-Z]{2}\.bin$/.test(f))) {
  const country = file.slice(0, 2)
  const raw = readFileSync(`${folder}/${file}`)
  const size = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }).length
  bytes += size
  if (size > 1_000_000) console.log(`${country} is too large: ${size}`, ++heavy)
  const pack = openPack(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer)
  if (pack.country !== country) console.log(`${file} says it is ${pack.country}`)
  const top = (towns.get(country) ?? []).sort((a, b) => b.population - a.population).slice(0, 20)
  const wrong = top.filter((p) => { const hit = pack.find(p.name)[0]; return !hit || distanceKm(hit.lat, hit.lng, p.lat, p.lng) > 25 })
  asked += top.length
  right += top.length - wrong.length
  if (wrong.length > 1) poor.push(`${country} ${top.length - wrong.length}/${top.length} (${wrong.slice(0, 3).map((p) => { const hit = pack.find(p.name)[0]; return `${p.name} -> ${hit ? `${hit.name}, ${hit.region}` : "nothing"}` }).join("; ")})`)
}
console.log(`${(bytes / 1e6).toFixed(1)} MB in all after brotli, ${heavy} over 1,000,000 bytes. Largest cities by their bare name: ${right} of ${asked} within 25 km`)
console.log(poor.join("\n"))
