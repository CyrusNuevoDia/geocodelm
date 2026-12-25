// node extras/zones/build/pack.ts <model.json>   ->   extras/zones/work/data.ts, extras/zones/dist/index.js
//
// Writes the model down as text, bundles the reader with it, and checks that the reader gives back what the model says.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"
import { loadPlaces, loadRegions } from "../../../bench/places.ts"
import { BASE, LAT_STEP, key, onSphere } from "../src/format.ts"
import { clock, data, rules } from "../test/rows.ts"
import type { Model } from "./learn.ts"
import type { Zone } from "./tz.ts"

const here = resolve(import.meta.dirname, "..")
const model: Model = JSON.parse(readFileSync(process.argv[2], "utf8"))
const listed: Record<string, Zone[]> = JSON.parse(readFileSync(`${data}/zones/build/zones.json`, "utf8"))

const letter = (digit: number) => {
  if (!(digit >= 0 && digit < BASE)) throw Error(`${digit} is no digit`)
  return String.fromCharCode(digit + (digit > 56 ? 36 : 35))
}
const three = (n: number) => letter(Math.floor(n / BASE ** 2)) + letter(Math.floor(n / BASE) % BASE) + letter(n % BASE)
let north = "", east = "", fine = "", zoned = ""
const lines = Object.keys(listed).sort().map((country) => {
  const several = model[country]
  if (!several) return `${country} ${listed[country][0].zone}`
  const { zones, west, step, regions } = several
  const anchors = several.anchors.map(([lat, lng, zone]) => ({ up: Math.round((lat + 90) / LAT_STEP), round: Math.round(((((lng - west) % 360) + 360) % 360) / step), zone })).sort((a, b) => a.up - b.up || a.round - b.round)
  let last = 0
  for (const { up, round, zone } of anchors) {
    let more = up - last
    for (; more >= BASE - 1; more -= BASE - 1) north += letter(BASE - 1)
    north += letter(more)
    last = up
    east += letter(Math.floor(round / BASE))
    fine += letter(round % BASE)
    zoned += letter(zone)
  }
  const groups = Map.groupBy(Object.keys(regions).map(Number).sort((a, b) => a - b), (region) => regions[region].map(letter).join(""))
  return [[country, ...zones].join(" "), [west, step, anchors.length].join(" "), ...[...groups].map(([has, names]) => `${has} ${names.map(three).join("")}`)].join("\t")
})
mkdirSync(`${here}/work`, { recursive: true })
mkdirSync(`${here}/dist`, { recursive: true })
writeFileSync(`${here}/work/data.ts`, Object.entries({ COUNTRIES: lines.join("\n"), NORTH: north, EAST: east, FINE: fine, ZONES: zoned }).map(([name, text]) => `export const ${name} = ${JSON.stringify(text)}\n`).join(""))
execFileSync("bun", ["build", `${here}/src/index.ts`, "--minify", "--format=esm", `--outfile=${here}/dist/index.js`], { stdio: ["ignore", "ignore", "inherit"] })

const bytes = readFileSync(`${here}/dist/index.js`)
const size = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 22 } }).length
console.log(`dist/index.js: ${bytes.length} bytes, ${size(bytes)} after brotli. Of that, by themselves: countries and regions ${size(Buffer.from(lines.join("\n")))}, ${zoned.length} anchors ${size(Buffer.from(north + east + fine + zoned))}`)

const began = performance.now()
const { zoneOfTown } = await import(`${here}/dist/index.js`)
console.log(`loaded in ${(performance.now() - began).toFixed(1)} ms`)

// The packed reader against a plain reading of the model, at random points.
const everywhere = Object.entries(model), chord = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + (x - b[i]) ** 2, 0)
let differ = 0
for (let i = 0; i < 20000; i++) {
  const [country, { zones, anchors }] = everywhere[i % everywhere.length]
  const near = anchors[Math.floor(Math.random() * anchors.length)], lat = Math.max(-90, Math.min(90, near[0] + (Math.random() - 0.5) * 4)), lng = near[1] + (Math.random() - 0.5) * 4
  const best = anchors.reduce((a, b) => (chord(onSphere(lat, lng), onSphere(b[0], b[1])) < chord(onSphere(lat, lng), onSphere(a[0], a[1])) ? b : a))
  if (zoneOfTown({ country, lat, lng }) !== zones[best[2]]) differ++
}
console.log(`${differ} of 20,000 random points differ from the model`)

const regions = loadRegions(), wrong = new Map<string, number>()
let same = 0, clocks = 0, peopleWrong = 0, people = 0, collisions = 0
const late: { people: number; what: string }[] = []
const zoneOf = new Map(readFileSync(`${data}/geonames/cities500.txt`, "utf8").trimEnd().split("\n").map((l) => l.split("\t")).map((c) => [+c[0], c[17]]))
const towns = loadPlaces()
for (const p of towns) {
  const region = regions.get(`${p.country}.${p.region}`) ?? "", got = zoneOfTown({ country: p.country, region, lat: p.lat, lng: p.lng }), want = zoneOf.get(p.id)!
  people += p.population
  if (rules(got) === rules(want)) { same++; clocks++; continue }
  if (clock(got) === clock(want)) clocks++
  else {
    peopleWrong += p.population
    late.push({ people: p.population, what: `${p.name}, ${p.country} ${region}: ${got} for ${want}` })
  }
  const kind = `${p.country} ${region}: ${got} for ${want}`
  wrong.set(kind, (wrong.get(kind) ?? 0) + 1)
}
for (const [country, of] of Map.groupBy([...regions].map(([code, name]) => ({ country: code.split(".")[0], name })), (r) => r.country)) {
  if (model[country]) collisions += of.length - new Set(of.map((r) => key(r.name))).size
}
console.log(`cities500: ${same} of ${towns.length} have GeoNames' zone, ${clocks} its clock in 2027. ${((100 * peopleWrong) / people).toFixed(3)}% of the people are in towns with another clock. ${collisions} region names share a key with another`)
console.log(`Another clock, largest first:\n${late.sort((a, b) => b.people - a.people).slice(0, 25).map((t) => `${t.people} ${t.what}`).join("\n")}\nAnother zone, by region:`)
console.log([...wrong].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([kind, n]) => `${n} ${kind}`).join("\n"))
