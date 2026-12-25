// node extras/zones/build/learn.ts <out.json> [hold] [k=9] [share=0.01] [gain=0.5] [unknown=1] [city=5] [fine=0.03] [only=US,MX]
//
// For each country with several zones, finds which zones each region has, and places anchors: points with a zone, so that the
// nearest anchor whose zone the region allows gives the right answer. It starts with far too many and drops every one that earns
// less than `gain`, cheapest first.
//   k         a settlement takes the zone most of its k nearest neighbours in the region have, since GeoNames has strays
//   share     a region has a zone if this share of its settlements does, or a town of 500 people
//   unknown   what a settlement asked without its region is worth. One in cities500 is worth `city`, any other 1
//   fine      how many degrees apart the anchors start near a border
//   hold      learn from nine tenths and score the rest, to choose the settings above
import { readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads"
import { clock, data, rules } from "../test/rows.ts"
import { LAT_STEP, LNG_STEPS, key, onSphere } from "../src/format.ts"
import type { Zone } from "./tz.ts"

export type Model = Record<string, { zones: string[]; west: number; step: number; regions: Record<string, number[]>; anchors: [number, number, number][] }>
type Options = { hold: boolean; k: number; share: number; gain: number; unknown: number; city: number; fine: number }
type Tally = { rows: number; zone: number; clock: number }

const BORDER_KM = 30, EARTH_KM = 6371
const chord = (km: number) => (2 * Math.sin(km / EARTH_KM / 2)) ** 2

function random(seed: number) {
  return () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9 | 0), ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32)
}

/** Points in cells of a degree or less, to find what's near. */
class Cells {
  cells = new Map<number, number[]>()
  size: number
  constructor(size: number, places: { lat: number; lng: number }[], some: Iterable<number>) {
    this.size = size
    for (const i of some) {
      const cell = this.cellOf(places[i].lat, places[i].lng)
      this.cells.get(cell)?.push(i) ?? this.cells.set(cell, [i])
    }
  }
  cellOf(lat: number, lng: number) {
    return Math.floor((lat + 90) / this.size) * 100000 + Math.floor((lng + 180) / this.size)
  }
  *around(lat: number, lng: number, km: number) {
    const tall = Math.ceil(km / 111 / this.size), wide = Math.min(Math.ceil(180 / this.size), Math.ceil(km / 111 / this.size / Math.max(0.01, Math.cos((lat * Math.PI) / 180))))
    const cell = this.cellOf(lat, lng)
    for (let y = -tall; y <= tall; y++) for (let x = -wide; x <= wide; x++) yield* this.cells.get(cell + y * 100000 + x) ?? []
  }
}

function learn(country: string, places: Zone[], options: Options) {
  const lines = readFileSync(`${data}/zones/build/points/${country}.tsv`, "utf8").split("\n").map((line) => line.split("\t"))
  // The zone with the most people comes first, since that's the one a whole country gets.
  const people = new Map<string, number>()
  for (const line of lines) people.set(rules(line[7]), (people.get(rules(line[7])) ?? 0) + +line[8])
  const nameOf = new Map([...places].reverse().map((p) => [rules(p.zone), p.zone]))
  const zones = [...nameOf.values()].sort((a, b) => (people.get(rules(b)) ?? 0) - (people.get(rules(a)) ?? 0))
  if (zones.length > 31) throw Error(`${country} has too many zones for a mask`)
  const index = new Map(zones.map((zone, z) => [rules(zone), z]))
  const cost = zones.map((a) => zones.map((b) => (a === b ? 0 : clock(a) === clock(b) ? 1 : 2)))

  const rows = lines.map(([id, lat, lng, listedIn, region, foundIn, foundRegion, zone, people]) => ({
    id: +id, lat: +lat, lng: +lng, home: listedIn === country, within: `${listedIn} ${region}`, region: listedIn === country ? region : null,
    foundRegion: foundIn === country ? foundRegion : null, label: index.get(rules(zone)) ?? -1, people: +people,
  }))
  // Where the tz project names a whole region, that settles it. GeoNames still has some of these under an older zone.
  const plain = (region: string) => key(region.replace(/\b(region of|region)\b/i, ""))
  const settled = new Map(places.flatMap((p) => (p.regions ?? []).map((name) => [plain(name), index.get(rules(p.zone))!] as const)))
  // But not where another zone is named after a place in that region, as Noronha is in Pernambuco.
  for (const p of places) {
    let host = "", least = 0.25
    for (const r of rows) if (r.region !== null && (r.lat - p.lat) ** 2 + (r.lng - p.lng) ** 2 < least) [host, least] = [r.region, (r.lat - p.lat) ** 2 + (r.lng - p.lng) ** 2]
    if (host && settled.get(plain(host)) !== index.get(rules(p.zone))) settled.delete(plain(host))
  }
  const own = rows.map((r) => (r.region === null ? undefined : settled.get(plain(r.region))))
  const found = Map.groupBy([...rows.keys()].filter((i) => own[i] !== undefined), (i) => rows[i].region!)
  const notes = [...found].map(([region, of]) => `${region} ${zones[own[of[0]]!]}, not so in GeoNames for ${of.filter((i) => rows[i].label !== own[i]).length} of ${of.length}`)
  const at = new Float64Array(rows.length * 3)
  rows.forEach((r, i) => at.set(onSphere(r.lat, r.lng), i * 3))
  const apart = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number) => (a[i * 3] - b[j * 3]) ** 2 + (a[i * 3 + 1] - b[j * 3 + 1]) ** 2 + (a[i * 3 + 2] - b[j * 3 + 2]) ** 2
  const isDev = (i: number) => options.hold && rows[i].id % 10 === 3
  const said = rows.map((r) => r.label)
  rows.forEach((r, i) => (r.label = own[i] ?? r.label))
  const known = [...rows.keys()].filter((i) => rows[i].label >= 0 && !isDev(i))
  const near = new Cells(0.1, rows, known)

  // Strays take the zone of their neighbours.
  const mixed = new Set([...Map.groupBy(known, (i) => rows[i].within)].filter(([, of]) => of.some((i) => rows[i].label !== rows[of[0]].label)).map(([within]) => within))
  const label = Int8Array.from(rows, (r) => r.label)
  if (options.k) for (const i of known) {
    if (!mixed.has(rows[i].within)) continue
    let close: [number, number][] = []
    for (const km of [10, 40]) {
      close = []
      for (const j of near.around(rows[i].lat, rows[i].lng, km)) if (j !== i && rows[j].within === rows[i].within) close.push([apart(at, i, at, j), j])
      if (close.length >= options.k) break
    }
    const votes = new Float64Array(zones.length)
    const vote = (j: number) => (votes[rows[j].label] += rows[j].people ? 3 : 1)
    vote(i)
    for (const [, j] of close.sort((a, b) => a[0] - b[0]).slice(0, options.k)) vote(j)
    const most = Math.max(...votes)
    if (votes[rows[i].label] < most) label[i] = votes.indexOf(most)
  }

  // Which zones each region has, the one with the most people first.
  const counts = new Map<number, { settlements: Float64Array; people: Float64Array }>()
  const all = new Float64Array(zones.length)
  const regionsOf = (i: number) => [...new Set([rows[i].region, rows[i].foundRegion].filter(Boolean).map((name) => key(name!)))]
  for (const i of known) {
    all[label[i]] += rows[i].people + 1e-3
    for (const region of regionsOf(i)) {
      const of = counts.get(region) ?? counts.set(region, { settlements: new Float64Array(zones.length), people: new Float64Array(zones.length) }).get(region)!
      of.settlements[label[i]]++
      of.people[label[i]] += rows[i].people + 1e-3
    }
  }
  const spelled = new Map(known.flatMap((i) => [rows[i].region, rows[i].foundRegion].map((name) => [key(name ?? ""), name] as const))), doubtful: string[] = []
  const pinned = new Map<number, Set<number>>()
  for (const p of places) {
    // The place a zone is named after has that zone, whatever GeoNames says.
    const here = onSphere(p.lat, p.lng)
    let best = -1, least = chord(50)
    for (const j of near.around(p.lat, p.lng, 50)) if (apart(here, 0, at, j) < least) [best, least] = [j, apart(here, 0, at, j)]
    if (best >= 0) for (const region of regionsOf(best)) (pinned.get(region) ?? pinned.set(region, new Set()).get(region)!).add(index.get(rules(p.zone))!)
  }
  const regions: Record<string, number[]> = {}, maskOf = new Map<number, number>()
  for (const [region, { settlements, people }] of counts) {
    const total = settlements.reduce((a, b) => a + b)
    const has = zones.map((_, z) => z).filter((z) => settlements[z] >= Math.max(2, options.share * total) || people[z] >= 500 || settlements[z] === total || pinned.get(region)?.has(z))
    if (!has.length) continue
    for (const z of zones.keys()) if (settlements[z] >= 2 && settlements[z] < 0.05 * total && settlements[z] >= 0.002 * total) doubtful.push(`${country} ${spelled.get(region)}: ${zones[z]} ${settlements[z]} of ${total}, ${Math.round(people[z])} of ${Math.round(people.reduce((a, b) => a + b))} people${has.includes(z) ? "" : ", left out"}`)
    regions[region] = has.sort((a, b) => people[b] - people[a])
    maskOf.set(region, has.reduce((mask, z) => mask | (1 << z), 0))
  }
  const everything = 2 ** zones.length - 1
  const allowed = (region: string | null) => (region && maskOf.get(key(region))) || everything

  // Longitudes start after the widest gap, so that a country across the date line stays in one piece.
  const around = [...places.map((p) => p.lng), ...known.map((i) => rows[i].lng)].sort((a, b) => a - b)
  let west = around[0], gap = around[0] + 360 - around.at(-1)!
  for (let i = 1; i < around.length; i++) if (around[i] - around[i - 1] > gap) [west, gap] = [around[i], around[i] - around[i - 1]]
  west = Math.floor(west * 100) / 100
  const step = Math.ceil(((360 - gap + 0.02) / LNG_STEPS) * 1e5) / 1e5
  const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180
  const snap = (lat: number, lng: number): [number, number] => [
    Math.round((lat + 90) / LAT_STEP) * LAT_STEP - 90,
    wrap(west + Math.min(LNG_STEPS, Math.max(0, Math.round((((lng - west) % 360) + 360) % 360 / step))) * step),
  ]

  // What the anchors have to get right. A settlement asks once per direction, by the region that direction knows.
  const asks: { lat: number; lng: number; mask: number; want: number; worth: number }[] = []
  const isSplit = (mask: number) => (mask & (mask - 1)) !== 0
  const seen = new Set<string>()
  for (const i of known) {
    const { lat, lng } = rows[i], want = label[i], worth = rows[i].people ? options.city : 1
    for (const region of new Set([rows[i].region, rows[i].foundRegion])) {
      if (region === null) continue
      const mask = allowed(region)
      if (isSplit(mask)) asks.push({ lat, lng, mask, want, worth: worth / 2 })
    }
    const cell = `${Math.floor(lat * 10)} ${Math.floor(lng * 10)} ${want}`
    if (!options.unknown || seen.has(cell)) continue
    seen.add(cell)
    asks.push({ lat, lng, mask: everything, want, worth: options.unknown })
  }

  const n = asks.length, spots = new Float64Array(n * 3)
  asks.forEach((a, i) => spots.set(onSphere(a.lat, a.lng), i * 3))
  type Anchor = { lat: number; lng: number; zone: number; spot: number[]; fixed: boolean }
  const anchors: (Anchor | null)[] = []
  const place = (lat: number, lng: number, zone: number, fixed = false): Anchor => {
    const [y, x] = snap(lat, lng)
    return { lat: y, lng: x, zone, spot: onSphere(y, x), fixed }
  }
  for (const p of places) anchors.push(place(p.lat, p.lng, index.get(rules(p.zone))!, true))

  // Start with far too many: the middle of each small cell's settlements, closer together near a border.
  const nearby = new Map<number, number>()
  for (const [cell, of] of near.cells) nearby.set(cell, of.reduce((mask, i) => mask | (1 << label[i]), 0))
  const start = new Map<string, { lat: number; lng: number; n: number; zone: number }>()
  for (const i of known) {
    const { lat, lng } = rows[i]
    const wide = Math.ceil(2.5 / Math.max(0.05, Math.cos((lat * Math.PI) / 180))), cell = near.cellOf(lat, lng)
    let others = 0
    for (let y = -2; y <= 2; y++) for (let x = -wide; x <= wide; x++) others |= nearby.get(cell + y * 100000 + x) ?? 0
    others &= ~(1 << label[i])
    const within = [rows[i].region, rows[i].foundRegion].some((region) => region !== null && allowed(region) & others)
    const size = within ? options.fine : others ? 0.25 : 1
    const id = `${size} ${Math.floor(lat / size)} ${Math.floor(lng / size)} ${label[i]}`
    const of = start.get(id) ?? start.set(id, { lat: 0, lng: 0, n: 0, zone: label[i] }).get(id)!
    of.lat += lat
    of.lng += lng
    of.n++
  }
  for (const { lat, lng, n, zone } of start.values()) anchors.push(place(lat / n, lng / n, zone))
  const dense = anchors.length

  // Each ask knows its nearest anchor and the runner-up, so the price of dropping an anchor is exact.
  const GRID = 0.5
  const grid = new Map<number, number[]>()
  const square = (lat: number, lng: number) => Math.floor((lat + 90) / GRID) * 1000 + Math.floor((lng + 180) / GRID)
  const enter = (a: number) => { const id = square(anchors[a]!.lat, anchors[a]!.lng); grid.get(id)?.push(a) ?? grid.set(id, [a]) }
  for (const a of anchors.keys()) enter(a)
  const first = new Int32Array(n).fill(-1), second = new Int32Array(n).fill(-1), d1 = new Float64Array(n).fill(Infinity), d2 = new Float64Array(n).fill(Infinity)
  const asking = anchors.map(() => new Set<number>())
  const offer = (i: number, a: number) => {
    const anchor = anchors[a]
    if (!anchor || !((asks[i].mask >> anchor.zone) & 1)) return
    const d = apart(spots, i, anchor.spot, 0)
    if (d < d1[i]) [d2[i], second[i], d1[i], first[i]] = [d1[i], first[i], d, a]
    else if (d < d2[i] && a !== first[i]) [d2[i], second[i]] = [d, a]
  }
  const settle = (i: number) => {
    first[i] = second[i] = -1
    d1[i] = d2[i] = Infinity
    const { lat, lng } = asks[i], cell = square(lat, lng), narrow = Math.cos((Math.min(89, Math.abs(lat) + 5) * Math.PI) / 180)
    let sure = false
    if (Math.abs(lng) < 170 && Math.abs(lat) < 75) for (let ring = 0; ring <= 6 && !sure; ring++) {
      for (let y = -ring; y <= ring; y++) for (let x = -ring; x <= ring; x += Math.abs(y) === ring ? 1 : 2 * ring || 1) for (const a of grid.get(cell + y * 1000 + x) ?? []) offer(i, a)
      sure = d2[i] < chord(ring * GRID * 111 * narrow)
    }
    if (!sure) {
      first[i] = second[i] = -1
      d1[i] = d2[i] = Infinity
      for (let a = 0; a < anchors.length; a++) offer(i, a)
    }
    if (first[i] >= 0) asking[first[i]].add(i)
    if (second[i] >= 0) asking[second[i]].add(i)
  }
  for (let i = 0; i < n; i++) settle(i)
  const price = (a: number) => {
    let loss = 0
    for (const i of asking[a]) if (first[i] === a) loss += asks[i].worth * ((second[i] < 0 ? 2 : cost[anchors[second[i]]!.zone][asks[i].want]) - cost[anchors[a]!.zone][asks[i].want])
    return loss
  }
  function drop(a: number) {
    const mine = [...asking[a]].filter((i) => first[i] === a || second[i] === a)
    const id = square(anchors[a]!.lat, anchors[a]!.lng)
    grid.set(id, grid.get(id)!.filter((b) => b !== a))
    anchors[a] = null
    asking[a].clear()
    mine.forEach(settle)
  }
  const chance = random(country.charCodeAt(0) * 256 + country.charCodeAt(1))
  const prune = () => {
    for (const least of [1e-9, 0.25, 0.5, 0.75, 1].map((part) => part * options.gain)) for (let pass = 0; pass < 3; pass++) {
      const order = [...anchors.keys()].filter((a) => anchors[a] && !anchors[a]!.fixed).map((a) => ({ a, loss: price(a) + chance() * 1e-6 })).filter((o) => o.loss < least).sort((x, y) => x.loss - y.loss)
      let dropped = 0
      for (const { a } of order) if (price(a) < least) { drop(a); dropped++ }
      if (!dropped) break
    }
  }
  const trained = () => {
    let right = 0
    for (let i = 0; i < n; i++) right += +(anchors[first[i]]!.zone === asks[i].want)
    return ((100 * right) / n).toFixed(2)
  }
  const stages = [`${dense} (${trained()}%)`]
  prune()
  const kept = anchors.filter((a) => a !== null)
  stages.push(`${kept.length} (${trained()}%)`)

  const nearest = (lat: number, lng: number, mask: number) => {
    const here = onSphere(lat, lng)
    let best = -1, least = Infinity
    for (const a of kept) if ((mask >> a.zone) & 1 && apart(here, 0, a.spot, 0) < least) [best, least] = [a.zone, apart(here, 0, a.spot, 0)]
    return best
  }
  const scores: Record<string, Tally> = {}, misses = new Map<string, number>()
  if (options.hold) for (const i of rows.keys()) {
    const r = { ...rows[i], label: said[i] }
    if (!isDev(i) || !r.home || r.label < 0) continue
    let others = 0, clocks = 0
    for (const j of near.around(r.lat, r.lng, BORDER_KM)) if (rows[j].label !== r.label && apart(at, i, at, j) < chord(BORDER_KM)) {
      others++
      if (cost[rows[j].label][r.label] === 2) clocks++
    }
    const asked = { forward: r.region, reverse: r.foundRegion, "no region": "" }
    for (const [by, region] of Object.entries(asked)) {
      if (region === null) continue
      const wrong = cost[nearest(r.lat, r.lng, allowed(region))][r.label]
      if (by === "reverse" && wrong && others >= 3) {
        const miss = `${country} ${region}: ${zones[nearest(r.lat, r.lng, allowed(region))]} for ${zones[r.label]}`
        misses.set(miss, (misses.get(miss) ?? 0) + 1)
      }
      for (const kind of ["all", ...(others >= 3 ? ["border"] : []), ...(clocks >= 3 ? ["clocks differ"] : [])]) {
        const of = (scores[`${kind}, ${by}`] ??= { rows: 0, zone: 0, clock: 0 })
        of.rows++
        of.zone += +(wrong === 0)
        of.clock += +(wrong < 2)
      }
    }
  }
  return { country, model: { zones, west, step, regions, anchors: kept.map((a) => [a.lat, a.lng, a.zone]) }, scores, misses: [...misses], asks: n, stages, doubtful, notes }
}

if (!isMainThread) {
  parentPort!.on("message", ({ country, places }) => parentPort!.postMessage(learn(country, places, workerData)))
} else {
  const [out, ...rest] = process.argv.slice(2)
  const option = (name: string, otherwise: number) => +(rest.find((r) => r.startsWith(`${name}=`))?.split("=")[1] ?? otherwise)
  const options: Options = { hold: rest.includes("hold"), k: option("k", 9), share: option("share", 0.01), gain: option("gain", 0.5), unknown: option("unknown", 1), city: option("city", 5), fine: option("fine", 0.03) }
  const only = rest.find((r) => r.startsWith("only="))?.slice(5).split(",")
  const zones: Record<string, Zone[]> = JSON.parse(readFileSync(`${data}/zones/build/zones.json`, "utf8"))
  const queue = Object.keys(zones).filter((c) => new Set(zones[c].map((z) => rules(z.zone))).size > 1 && (!only || only.includes(c)))
  // The slowest first.
  queue.sort((a, b) => zones[b].length - zones[a].length)
  const model: Model = {}, scores: Record<string, Tally> = {}, misses: [string, number][] = [], began = performance.now()
  await Promise.all(Array.from({ length: Math.min(queue.length, availableParallelism()) }, () => new Promise<void>((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: options, resourceLimits: { maxOldGenerationSizeMb: 6000 } })
    const next = () => {
      const country = queue.shift()
      if (country) return worker.postMessage({ country, places: zones[country] })
      worker.terminate()
      done()
    }
    worker.on("error", fail)
    worker.on("message", (got: ReturnType<typeof learn>) => {
      model[got.country] = got.model as Model[string]
      console.log(`${got.country}: ${got.model.zones.length} zones, ${Object.keys(got.model.regions).length} regions, ${got.asks} asks, anchors ${got.stages.join(" then ")}, ${((performance.now() - began) / 1000).toFixed(0)} s`)
      for (const [kind, of] of Object.entries(got.scores)) {
        const sum = (scores[kind] ??= { rows: 0, zone: 0, clock: 0 })
        for (const what of ["rows", "zone", "clock"] as const) sum[what] += of[what]
      }
      misses.push(...got.misses)
      for (const note of got.notes) console.log(`  whole: ${note}`)
      for (const pair of got.doubtful) console.log(`  small part: ${pair}`)
      next()
    })
    next()
  })))
  writeFileSync(out, JSON.stringify(model))
  console.log(`${Object.values(model).reduce((sum, m) => sum + m.anchors.length, 0)} anchors, ${Object.values(model).reduce((sum, m) => sum + Object.keys(m.regions).length, 0)} regions`)
  if (options.hold) {
    console.table(Object.fromEntries(Object.entries(scores).sort().map(([kind, of]) => [kind, { rows: of.rows, "zone right": +((100 * of.zone) / of.rows).toFixed(2), "clock right 2027": +((100 * of.clock) / of.rows).toFixed(2) }])))
    console.log(misses.sort((a, b) => b[1] - a[1]).slice(0, 25).map(([miss, times]) => `${times} ${miss}`).join("\n"))
  }
}
