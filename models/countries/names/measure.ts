// PACKS=<folder> node models/countries/names/measure.ts [how many, 5000] [other folder, whose packs win] [--raw]
// For the largest places of the world, typed by name with the country given: is the pack's region the one models/reverse/10mb and the world package name?
import { existsSync, readFileSync } from "node:fs"
import { openPack, type Pack } from "../engine/index.ts"
import { withRegions } from "./asia.ts"
import { open } from "../../reverse/10mb/dist/index.js"

// --raw reads East Asian packs without the names in their header, as models/countries/engine does today.
const raw = process.argv.includes("--raw")
const [many = "5000", first] = process.argv.slice(2).filter((a) => a !== "--raw")
const folders = [first, process.env.PACKS ?? "models/countries/dist"].filter(Boolean)
const { reverse } = await open()
const world = new Map(readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n").map((l) => l.split("\t").slice(0, 2) as [string, string]))
const packs = new Map<string, Pack | null>()
const packOf = (country: string) => {
  if (!packs.has(country)) {
    const path = folders.map((f) => `${f}/${country}.bin`).find((f) => existsSync(f))
    const file = path && readFileSync(path)
    const buffer = file && (file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
    packs.set(country, buffer ? (raw ? openPack(buffer) : withRegions(buffer, openPack(buffer))) : null)
  }
  return packs.get(country)
}
const places = readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n").map((l) => l.split("\t")).filter((c) => c[7] !== "PPLX").sort((a, b) => +b[14] - +a[14]).slice(0, +many)
const tally = { places: 0, silent: 0, "no region in the pack": 0, "no region in reverse": 0, compared: 0, "same as reverse": 0, "same as the world package": 0, "world package same as reverse": 0 }
const countries = new Map<string, [same: number, all: number]>()
const differ = new Map<string, number>()
for (const c of places) {
  tally.places++
  const hit = packOf(c[8])?.find(c[1], 1)[0]
  if (!hit) { tally.silent++; continue }
  const there = reverse(hit.lat, hit.lng)
  if (!hit.region) { tally["no region in the pack"]++; differ.set(`${c[8]} null`, (differ.get(`${c[8]} null`) ?? 0) + 1); continue }
  if (!there?.region) { tally["no region in reverse"]++; continue }
  tally.compared++
  const said = world.get(`${c[8]}.${c[10]}`)
  if (said === there.region) tally["world package same as reverse"]++
  if (said === hit.region) tally["same as the world package"]++
  const row = countries.get(c[8]) ?? countries.set(c[8], [0, 0]).get(c[8])!
  row[1]++
  if (hit.region === there.region) { tally["same as reverse"]++; row[0]++ }
  else { const key = `${c[8]} ${hit.region} | ${there.region}${there.country === c[8] ? "" : ` (${there.country})`} | ${said}`; differ.set(key, (differ.get(key) ?? 0) + 1) }
}
console.log(tally)
console.log([...countries].filter(([, [s, n]]) => s < n).sort((a, b) => b[1][1] - b[1][0] - a[1][1] + a[1][0]).map(([c, [s, n]]) => `${c} ${s}/${n}`).join(", "))
console.log([...differ].sort((a, b) => b[1] - a[1]).slice(0, +(process.env.LIST ?? 400)).map(([k, n]) => `${n} ${k}`).join("\n"))
