// node --max-old-space-size=24000 reverse/final/test/lists.ts
//
// Points whose town is known from GeoNames' settlement list and postcode file, without any outlines: at a village's own
// coordinates, the municipality its admin codes name. points.py turns the result into rows of the test.
// First:
//   unzip -p data/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' '$7=="A"' > data/regions/test/admins.tsv
//   awk -F'\t' '$15>0' data/geonames-all/populated.tsv > data/regions/test/peopled.tsv
import { createHash } from "node:crypto"
import { createReadStream, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { random } from "../../../bench/noise.ts"
import { COUNTRIES, FOCUS, LEVELS, METROPOLIS } from "./countries.ts"
import { keys } from "./names.ts"

const DATA = new URL("../../../data/", import.meta.url).pathname
const PER_COUNTRY = { focus: 600, other: 240 } // for each of "people" and "land"
const NEAR = 10 // km

async function* rows(path: string) {
  for await (const line of createInterface({ input: createReadStream(DATA + path), crlfDelay: Infinity })) yield line.split("\t")
}
const km = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const known = new Set(COUNTRIES)

// Admin areas by their full path of codes, such as BR.05.2901304.
type Unit = { names: string[]; level: number; path: string; lat: number; lng: number }
const units = new Map<string, Unit>()
const regions = new Map<string, string[]>()
const counties: Spot[] = []
for await (const c of rows("regions/test/admins.tsv")) {
  const country = c[8]
  if (!known.has(country)) continue
  const names = [...new Set([c[1], c[2], ...c[3].split(",")].filter((n) => n && !/^[A-Z]{0,3}\d*$/.test(n)))]
  const level = +(/^ADM([1-4])$/.exec(c[7])?.[1] ?? 0)
  if (level === 1) regions.set(`${country}.${c[10]}`, names)
  if (level >= 2 && c[8 + level + 1]) {
    const path = [country, c[10], c[11], c[12], c[13]].slice(0, level + 1).join(".")
    units.set(path, { names, level, path, lat: +c[4], lng: +c[5] })
  }
  if (country === "CN" && level === 3 && c[12]) counties.push({ lat: +c[4], lng: +c[5], name: c[1], names: names.join("\t"), path: [c[10], c[11], c[12], ""], source: "county" })
}
for (const line of readFileSync(DATA + "geonames/admin1CodesASCII.txt", "utf8").split("\n")) {
  const [code, name, ascii] = line.split("\t")
  if (name && known.has(code.slice(0, 2))) regions.set(code, [...new Set([...(regions.get(code) ?? []), name, ascii])])
}

type Spot = { lat: number; lng: number; name: string; names: string; path: string[]; source: string; raw?: string[] }
const spots = new Map<string, Spot[]>(COUNTRIES.map((c) => [c, []]))
spots.get("CN")!.push(...counties)
// A municipality also goes by the name of its seat: people call Venezuela's Municipio Libertador by its town.
const seats = new Map<string, string[]>()
for await (const c of rows("geonames-all/populated.tsv")) {
  if (!known.has(c[8]) || /^PPL(Q|W|H|CH)$/.test(c[7])) continue
  const rank = c[7] === "PPLC" || c[7] === "PPLA" ? 1 : +(/^PPLA([2-4])$/.exec(c[7])?.[1] ?? 9)
  for (const level of LEVELS[c[8]] ?? []) if (rank <= level && c[9 + level]) {
    const path = [c[8], ...c.slice(10, 10 + level)].join(".")
    seats.set(path, [...(seats.get(path) ?? []), c[1], c[2], ...c[3].split(",")].filter(Boolean))
  }
  spots.get(c[8])!.push({ lat: +c[4], lng: +c[5], name: c[1], names: [c[1], c[2], ...c[3].split(",").slice(0, 40)].join("\t"), path: c.slice(10, 14), source: "settlement" })
}
const accuracy: Record<string, number[]> = {}
for await (const c of rows("geonames-postcodes/allCountries.txt")) {
  if (!known.has(c[0])) continue
  ;(accuracy[c[0]] ??= [0, 0, 0, 0, 0, 0, 0])[+c[11] || 0]++
  // Below 4 the position is an estimate, often another town's.
  if (+c[11] < 4 || !LEVELS[c[0]]) continue
  spots.get(c[0])!.push({ lat: +c[9], lng: +c[10], name: c[2], names: c[2], path: [c[4], c[6], c[8], ""], source: "postcode", raw: ["", "", c[5], c[7]] })
}
console.log("postcode rows by accuracy, 0 to 6:", Object.entries(accuracy).map(([c, n]) => `${c} ${n.join("/")}`).join(", "))

// The postcode file has codes of its own in some countries. There a municipality is found by its name, within 100 km.
const byName = new Map<string, Unit[]>()
for (const unit of units.values()) {
  const country = unit.path.slice(0, 2)
  if (!LEVELS[country]?.includes(unit.level)) continue
  for (const k of new Set(unit.names.flatMap(keys))) (byName.get(`${country} ${unit.level} ${k}`) ?? byName.set(`${country} ${unit.level} ${k}`, []).get(`${country} ${unit.level} ${k}`)!).push(unit)
}
const named = (country: string, level: number, spot: Spot, raw: string) =>
  keys(raw)
    .flatMap((k) => byName.get(`${country} ${level} ${k}`) ?? [])
    .map((unit) => [km(spot.lat, spot.lng, unit.lat, unit.lng), unit] as const)
    .filter(([away]) => away < 100)
    .sort((a, b) => a[0] - b[0])[0]?.[1]

// The municipality is the first of the country's levels that the row has a code for and whose name is known.
function municipality(country: string, spot: Spot): { path: string; names: string[] } | undefined {
  for (const level of LEVELS[country] ?? []) {
    const raw = spot.raw?.[level]
    const unit = (spot.path[level - 1] && units.get([country, ...spot.path.slice(0, level)].join("."))) || (raw && named(country, level, spot, raw))
    if (unit) return { path: unit.path, names: [...new Set([...unit.names, ...(raw ? [raw] : [])])] }
    if (raw) return { path: `${country} ${raw}`, names: [raw] }
  }
}
const cell = (lat: number, lng: number) => `${Math.floor(lat * 5)},${Math.floor(lng * 5)}`

// China's settlements carry their prefecture but not their county. One within 5 km of a county's own point, in its
// prefecture and with every other county at least 25 km away, is taken to be in it. This is an inference.
const centres = Map.groupBy(counties, (c) => cell(c.lat, c.lng))
for (const s of spots.get("CN")!) {
  if (s.source !== "settlement" || s.path[2]) continue
  const close: [number, Spot][] = []
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) for (const c of centres.get(cell(s.lat + y / 5, s.lng + x / 5)) ?? []) close.push([km(s.lat, s.lng, c.lat, c.lng), c])
  const [first, second] = close.sort((a, b) => a[0] - b[0])
  if (!first || first[0] > 5 || (second && second[0] < 25) || first[1].path[1] !== s.path[1]) continue
  s.path = first[1].path
  s.source = "near a county's point"
}
type City = { lat: number; lng: number; people: number; names: string[]; capital: boolean }
const cities = new Map<string, City[]>()
for await (const c of rows("geonames/cities500.txt"))
  if (known.has(c[8]) && +c[14] > 0) (cities.get(c[8]) ?? cities.set(c[8], []).get(c[8])!).push({ lat: +c[4], lng: +c[5], people: +c[14], names: [c[1], c[2]], capital: /^PPL[AC]$/.test(c[7]) })

const out: string[] = []
const names: Record<string, { towns: string[]; regions: string[][] }> = {}
const report: Record<string, object> = {}
for (const country of COUNTRIES) {
  const all = spots.get(country)!
  const next = random(`regions:${country}`)
  const grid = new Map<string, Spot[]>()
  for (const s of all) (grid.get(cell(s.lat, s.lng)) ?? grid.set(cell(s.lat, s.lng), []).get(cell(s.lat, s.lng))!).push(s)
  const near = (lat: number, lng: number, reach: number) => {
    const [dy, dx] = [Math.ceil(reach / 22.2), Math.ceil(reach / 22.2 / Math.cos((lat * Math.PI) / 180))]
    const found: Spot[] = []
    for (let y = -dy; y <= dy; y++) for (let x = -dx; x <= dx; x++) for (const s of grid.get(cell(lat + y / 5, lng + x / 5)) ?? []) if (km(lat, lng, s.lat, s.lng) <= reach) found.push(s)
    return found
  }
  // Rows that name no municipality still say the region. Prefer the others.
  const pick = (from: Spot[]) => {
    const good = from.filter((s) => municipality(country, s))
    const pool = good.length ? good : from
    return pool[Math.floor(next() * pool.length)]
  }
  const size = FOCUS.has(country) ? PER_COUNTRY.focus : PER_COUNTRY.other
  const chosen = new Map<Spot, string>()
  const taken = new Set<string>() // many postcodes share one position
  const take = (spot: Spot, sample: string) => {
    const at = `${spot.lat},${spot.lng}`
    if (!taken.has(at)) chosen.set(spot, sample)
    taken.add(at)
  }

  // Where people live: a town by population, then a settlement or postcode within the town's likely extent.
  const homes = cities.get(country) ?? []
  const total: number[] = []
  for (const h of homes) total.push((total.at(-1) ?? 0) + h.people)
  for (let tries = 0; tries < size * 8 && chosen.size < size && homes.length; tries++) {
    const at = next() * total.at(-1)!
    let [low, high] = [0, total.length - 1]
    while (low < high) { const middle = (low + high) >> 1; if (total[middle] > at) high = middle; else low = middle + 1 }
    const home = homes[low]
    const spot = pick(near(home.lat, home.lng, Math.min(15, Math.max(1.5, 2 * Math.sqrt(home.people / 50_000)))))
    if (spot) take(spot, "people")
  }
  const people = chosen.size
  // Evenly over settled land: a cell of 0.2 degrees, weighted by its size, then one settlement in it.
  const cells = [...grid.entries()]
  for (let tries = 0; tries < size * 20 && chosen.size < people + size; tries++) {
    const inside = cells[Math.floor(next() * cells.length)][1]
    if (next() > Math.cos((inside[0].lat * Math.PI) / 180)) continue
    take(pick(inside), "land")
  }

  const townKeys = new Set<string>()
  for (const [path, unit] of units) if (path.startsWith(country + ".")) for (const n of unit.names) for (const k of keys(n)) townKeys.add(k)
  for (const s of all) for (const k of keys(s.name)) townKeys.add(k)
  names[country] = { towns: [...townKeys], regions: [...regions].filter(([path]) => path.startsWith(country + ".")).map(([, n]) => [...new Set(n.flatMap(keys))]) }

  let withTown = 0
  for (const [spot, sample] of chosen) {
    const own = municipality(country, spot)
    const region = regions.get(`${country}.${spot.path[0]}`) ?? null
    let town: string[] | null = null
    let also: string[] = []
    if (own) {
      withTown++
      town = [...new Set([...own.names, ...(seats.get(own.path) ?? []), ...spot.names.split("\t")])]
      const higher = [2, 3, 4].map((level) => units.get([country, ...spot.path.slice(0, level)].join("."))?.names ?? [])
      // A ward's city counts too: Naka-ku is Yokohama, and Shushan Qu is Hefei.
      const ward = own.names.some((n) => /( Ku|-ku| Qu| District|区)$/.test(n))
      if (ward && ["JP", "CN"].includes(country)) town.push(...(units.get([country, ...spot.path.slice(0, 2)].join("."))?.names ?? []))
      const inside = near(spot.lat, spot.lng, NEAR).filter((s) => municipality(country, s)?.path === own.path)
      // Sydney, London and Lima are many municipalities. The city's name is true there, but it isn't what the files say.
      const metropolis = METROPOLIS.has(country) ? homes.filter((h) => h.capital && h.people > 500_000 && km(h.lat, h.lng, spot.lat, spot.lng) < Math.min(40, 2 * Math.sqrt(h.people / 20_000))) : []
      also = [...higher.flat(), ...metropolis.flatMap((h) => h.names), ...inside.map((s) => s.name), ...(region ?? [])]
    }
    const key = (list: string[]) => [...new Set(list.flatMap(keys))]
    const [townSet, alsoSet] = [town && key(town), key(also)]
    out.push(JSON.stringify({ country, sample, source: spot.source, lat: spot.lat, lng: spot.lng, name: spot.name, municipality: own?.names[0] ?? null, region: region && key(region), town: townSet, also: alsoSet.filter((k) => !townSet?.includes(k)) }))
  }
  // How often a unit of each level has a settlement of its own name: a high share marks the level people call a town.
  const has = new Map<string, boolean>()
  const step = Math.max(1, Math.floor(all.length / 60_000))
  for (let i = 0; i < all.length; i += step) for (const level of [2, 3, 4]) {
    if (all[i].source !== "settlement") continue
    const path = [country, ...all[i].path.slice(0, level)].join(".")
    const unit = units.get(path)
    if (unit && all[i].path[level - 1] && !has.get(path)) has.set(path, keys(all[i].name).some((k) => unit.names.some((n) => keys(n).includes(k))))
  }
  const share = [2, 3, 4].map((level) => { const at = [...has].filter(([path]) => units.get(path)!.level === level); return at.length ? `${Math.round((100 * at.filter(([, yes]) => yes).length) / at.length)}% of ${at.length}` : "-" })
  report[country] = { spots: all.length, people, land: chosen.size - people, "with town": withTown, sources: [...Map.groupBy(chosen.keys(), (s) => s.source)].map(([k, v]) => `${v.length} ${k}`).join(", "), "level 2 named after a town": share[0], "level 3": share[1], "level 4": share[2], used: LEVELS[country]?.join() ?? "none" }
}
writeFileSync(DATA + "regions/test/lists.jsonl", out.join("\n") + "\n")
writeFileSync(DATA + "regions/test/names.json", JSON.stringify(names))
console.table(report)
console.log(out.length, "points,", createHash("sha256").update(out.join("\n")).digest("hex").slice(0, 16))
