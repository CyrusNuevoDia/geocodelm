// node --max-old-space-size=12000 extras/zones/test/make.ts
//
// Writes data/zones/test/{tune,held}.jsonl from GeoNames' full list and the hand-written data/zones/test/traps.tsv.
// Prints counts, and where GeoNames' nearest settlement disagrees with the published rule for a trap.
import { createReadStream, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { distanceKm, loadPlaces } from "../../../bench/places.ts"
import { KINDS, clock, data, isHeld, isReserved, order, rules, type Row } from "./rows.ts"

const EACH = 4000
const NEAR_KM = 30
const NEIGHBOURS = 3 // one misplaced settlement doesn't make a border
const LEFT_OUT = new Set(["PPLQ", "PPLW", "PPLH", "PPLCH", "PPLX"]) // abandoned, destroyed, historical, and parts of towns

/** The tz project lists two zones for Xinjiang. And its zone.tab gives Vietnam one zone, while zone1970.tab puts the north in Bangkok's. */
const accepted = (s: Settlement) => {
  if (s.country === "CN" && s.zone === "Asia/Urumqi") return [s.zone, "Asia/Shanghai"]
  if (s.country === "VN" && (s.zone === "Asia/Bangkok" || s.lat > 17)) return ["Asia/Ho_Chi_Minh", "Asia/Bangkok"]
  return [s.zone]
}

type Settlement = { id: number; name: string; country: string; lat: number; lng: number; zone: string; code: string }
const all: Settlement[] = []
let blank = 0
for await (const line of createInterface({ input: createReadStream(`${data}/geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (!c[17]) { blank++; continue }
  if (!rules(c[17])) throw Error(`unknown zone ${c[17]}`)
  all.push({ id: +c[0], name: c[1], country: c[8], lat: +c[4], lng: +c[5], zone: c[17], code: c[7] })
}

const PER_DEGREE = 4, WIDE = 360 * PER_DEGREE
const cells = new Map<number, Settlement[]>()
const rowOf = (lat: number) => Math.floor((lat + 90) * PER_DEGREE), columnOf = (lng: number) => Math.floor((lng + 180) * PER_DEGREE)
for (const s of all) {
  const key = rowOf(s.lat) * WIDE + (columnOf(s.lng) % WIDE)
  cells.get(key)?.push(s) ?? cells.set(key, [s])
}
function* around(lat: number, lng: number, km: number) {
  const tall = Math.ceil((km / 111) * PER_DEGREE), wide = Math.min(WIDE / 2 - 1, Math.ceil(((km / 111) * PER_DEGREE) / Math.max(0.001, Math.cos((lat * Math.PI) / 180))))
  for (let y = rowOf(lat) - tall; y <= rowOf(lat) + tall; y++)
    for (let x = columnOf(lng) - wide; x <= columnOf(lng) + wide; x++) {
      const cell = cells.get(y * WIDE + ((x + WIDE) % WIDE))
      if (cell) yield cell
    }
}
const mixed = new Map([...cells.values()].map((cell) => [cell, new Set(cell.map((s) => s.zone))]))
const hasBorder = (s: Settlement, read: (zone: string) => string) => {
  let others = 0
  for (const cell of around(s.lat, s.lng, NEAR_KM)) {
    if ([...mixed.get(cell)!].every((zone) => read(zone) === read(s.zone))) continue
    for (const o of cell) if (read(o.zone) !== read(s.zone) && distanceKm(s.lat, s.lng, o.lat, o.lng) <= NEAR_KM && ++others >= NEIGHBOURS) return true
  }
  return false
}

const inCities = new Set(loadPlaces().map((p) => p.id))
const pool = all.filter((s) => !inCities.has(s.id) && !LEFT_OUT.has(s.code) && isReserved(s.id))
/** Each kind draws in an order of its own, so the samples hardly overlap. */
const shuffled = (kind: string) => pool.map((s) => ({ s, order: order(`${kind}:${s.id}`) })).sort((a, b) => (a.order < b.order ? -1 : 1)).map(({ s }) => s)

const people = new Map(
  readFileSync(`${data}/geonames/countryInfo.txt`, "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")).map((c) => [c[0], +c[7]] as const),
)
const everyone = [...people.values()].reduce((a, b) => a + b)
const quota = new Map([...people].map(([country, n]) => [country, (EACH * n) / everyone]))
let short = 0
const inCountry = Map.groupBy(shuffled("by population"), (s) => s.country)
const byPopulation = [...quota].flatMap(([country, n]) => {
  // The fraction becomes one more row with that chance, by a fixed hash, so small countries aren't always left out.
  const want = Math.floor(n) + (parseInt(order(country).slice(0, 8), 16) / 2 ** 32 < n % 1 ? 1 : 0)
  const got = (inCountry.get(country) ?? []).slice(0, want)
  short += want - got.length
  return got
})
const first = (kind: string, test: (s: Settlement) => boolean) => {
  const out: Settlement[] = []
  for (const s of shuffled(kind)) if (test(s) && out.push(s) === EACH) break
  return out
}
const samples: Record<string, Settlement[]> = {
  even: first("even", () => true),
  "by population": byPopulation,
  border: first("border", (s) => hasBorder(s, rules)),
  "border, clocks differ": first("border, clocks differ", (s) => hasBorder(s, clock)),
}

const nearest = (lat: number, lng: number) => {
  let best: Settlement | undefined, km = NEAR_KM
  for (const cell of around(lat, lng, NEAR_KM)) for (const s of cell) {
    const d = distanceKm(lat, lng, s.lat, s.lng)
    if (d < km) [best, km] = [s, d]
  }
  return best && { ...best, km }
}
const traps = readFileSync(`${data}/zones/test/traps.tsv`, "utf8").trimEnd().split("\n").slice(1).map((line) => line.split("\t")).map(([kind, name, text, lat, lng, zones, why]) => ({ kind, name, text, country: "", lat: +lat, lng: +lng, zones: zones.split(","), why }))
let agree = 0, compared = 0
for (const t of traps) {
  if (!t.why || !t.zones.every(rules) || !(Math.abs(t.lat) <= 90 && Math.abs(t.lng) <= 180)) throw Error(`bad trap ${t.name}`)
  if (t.kind === "sea") continue
  const n = nearest(t.lat, t.lng)
  if (!n) continue
  compared++
  if (t.zones.some((z) => rules(z) === rules(n.zone))) agree++
  else console.log(isHeld(t.name) ? "a held trap disagrees" : `trap ${t.name}: rule says ${t.zones}, GeoNames' ${n.name} ${n.km.toFixed(0)} km away says ${n.zone}`)
}
console.log(`${agree} of the ${compared} traps with a GeoNames settlement within 30 km agree with it`)

const rows: (Row & { key: string })[] = [
  ...Object.entries(samples).flatMap(([kind, list]) => list.map((s) => ({ key: `${s.id}`, kind, name: s.name, country: s.country, lat: s.lat, lng: s.lng, zones: accepted(s) }))),
  ...traps.flatMap(({ text, ...t }) => [{ key: t.name, ...t }, ...(text ? [{ key: t.name, ...t, kind: "traps by name", text }] : [])]),
]
const seaPoint = rows.filter((r) => r.kind === "sea").find((r) => rules(r.zones[0]) !== rules(`Etc/GMT${r.lng < 0 ? "+" : "-"}${Math.abs(Math.round(r.lng / 15))}`))
if (seaPoint) throw Error(`wrong nautical zone at ${seaPoint.name}`)
for (const split of ["tune", "held"]) {
  const half = rows.filter((r) => isHeld(r.key) === (split === "held"))
  writeFileSync(`${data}/zones/test/${split}.jsonl`, half.map(({ key, ...row }) => JSON.stringify(row)).join("\n") + "\n")
  console.log(split, Object.fromEntries(KINDS.map((kind) => [kind, half.filter((r) => r.kind === kind).length])))
}

const top = (keys: string[]) => {
  const counts = new Map<string, number>()
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
  return `${counts.size}: ${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${((100 * n) / keys.length).toFixed(1)}%`).join(", ")}`
}
// A few settlements carry a wrong zone, so 99 in 100 is enough to call a country one zone.
const zonesOf = Map.groupBy(all, (s) => s.country)
const single = new Set([...zonesOf].filter(([, of]) => Math.max(...[...Map.groupBy(of, (s) => rules(s.zone)).values()].map((g) => g.length)) >= 0.99 * of.length).map(([country]) => country))
const drawn = Object.values(samples).flat()
console.log({ settlements: all.length, blank, reservedPool: pool.length, short, drawn: drawn.length, different: new Set(drawn).size })
for (const [kind, list] of Object.entries(samples)) {
  console.log(`\n${kind}, ${list.length} rows`)
  console.log(`  countries ${top(list.map((s) => s.country))}`)
  console.log(`  zones ${top(list.map((s) => s.zone))}`)
  console.log(`  in a country with one set of rules ${((100 * list.filter((s) => single.has(s.country)).length) / list.length).toFixed(1)}%, with two accepted answers ${list.filter((s) => accepted(s).length > 1).length} rows`)
}
