// node evals/autocomplete/picker-real.ts [dist-dir] [--held | --misses]
import { hash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { fold, random } from "../noise.ts"
import { distanceKm, loadPlaces, loadRegions, type Place } from "../places.ts"
import type { Suggestion, SuggestOptions } from "../../packages/core/src/types.d.ts"; type Autocomplete = { suggest(prefix: string, options?: SuggestOptions): Promise<Suggestion[]> }

const args = process.argv.slice(2)
const held = args.includes("--held"), misses = args.includes("--misses")
const [dir = "packages/autocomplete/dist", extra] = args.filter(a => !a.startsWith("-"))
if (extra !== undefined || (held && misses) || args.some(a => a.startsWith("-") && !["--held", "--misses"].includes(a))) {
  console.error("usage: node evals/autocomplete/picker-real.ts [dist-dir] [--held | --misses]")
  process.exit(2)
}

type Point = { lat: number; lng: number }
type Query = { text: string; near?: Point; radiusKm?: number }
type Case = Query & { city: Place }
const isHeld = (id: number) => Boolean(hash("sha256", String(id), "buffer")[0] & 1)
const km = (a: Point, b: Point) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const regions = loadRegions()
const capitals = new Map(readFileSync(new URL("../../datasets/geonames/countryInfo.txt", import.meta.url), "utf8")
  .split("\n").filter(line => /^[A-Z]{2}\t/.test(line)).map(line => {
    const c = line.split("\t")
    return [c[0], fold(c[5])]
  }))
const places = loadPlaces()
const byName = Map.groupBy(places, p => fold(p.ascii))
const eligible = places.filter(p => capitals.has(p.country) &&
  (p.population >= 15_000 || fold(p.name) === capitals.get(p.country)) && p.ascii.length >= 3)

// Horizontal neighbours and the two closest keys on each adjacent staggered row.
const keys = ["qwertyuiop", "asdfghjkl", "zxcvbnm"].flatMap((row, y) =>
  [...row].map((letter, i) => ({ letter, x: i + [0, 0.25, 0.75][y], y })))
const neighbors = new Map(keys.map(k => [k.letter, keys.filter(j =>
  j !== k && Math.abs(j.y - k.y) <= 1 && Math.abs(j.x - k.x) <= 1).map(j => j.letter)]))

function build(sealed: boolean) {
  const pool = eligible.filter(p => isHeld(p.id) === sealed)
  const used = new Set<number>()
  const groups = new Map<string, Case[]>()
  const next = random("mobile-picker-" + sealed)
  const pick = <T>(items: T[]) => items[Math.floor(next() * items.length)]
  function take(group: string, n: number, make: (p: Place, name: string, i: number) => Query | undefined) {
    const rows: Case[] = []
    const seen = new Set<string>()
    for (const city of pool) {
      if (used.has(city.id)) continue
      const query = make(city, city.ascii.toLowerCase(), rows.length)
      if (!query || seen.has(query.text)) continue
      rows.push({ city, ...query })
      seen.add(query.text)
      used.add(city.id)
      if (rows.length === n) break
    }
    if (rows.length !== n) throw Error("Insufficient cities for " + group)
    groups.set(group, rows)
  }
  function jitter(p: Place, distance: number) {
    const angle = next() * 2 * Math.PI
    const lat = p.lat + distance * Math.cos(angle) / 111.195
    const lng = p.lng + distance * Math.sin(angle) / (111.195 * Math.cos((lat + p.lat) * Math.PI / 360))
    return { lat, lng: (lng + 540) % 360 - 180 }
  }
  take("short-prefix", 400, (_, name) => {
    const text = name.slice(0, pick([2, 3, 4]))
    if (/^[a-z]{2,4}$/.test(text)) return { text }
  })
  function edit(name: string, swap: boolean) {
    const min = swap ? 4 : 5
    if (name.length < min) return
    const chars = [...name.slice(0, min + Math.floor(next() * (Math.min(12, name.length) - min + 1)))]
    const positions = chars.map((_, i) => i).filter(i => neighbors.has(chars[i]) &&
      (!swap || (neighbors.has(chars[i + 1]) && chars[i] !== chars[i + 1])))
    if (!positions.length || chars.at(-1) === " ") return
    const i = pick(positions)
    if (swap) [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]]
    else chars[i] = pick(neighbors.get(chars[i])!)
    return { text: chars.join("") }
  }
  take("qwerty-typo", 400, (_, name) => edit(name, false))
  take("transposition", 300, (_, name) => edit(name, true))
  take("dropped-space-diacritic", 300, p => {
    const original = p.name.toLowerCase()
    const text = original.normalize("NFD").replace(/\p{M}|\s/gu, "").normalize("NFC")
    if (text !== original && /^[a-z]+$/.test(text)) return { text }
  })
  take("near-ambiguous", 400, (p, text) => {
    // A larger namesake makes an unscoped popularity ranking a real competitor.
    if (!byName.get(fold(text))!.some(q => q.population > p.population && km(p, q) >= 200)) return
    const near = jitter(p, 5 + next() * 35)
    if (km(p, near) >= 5 && km(p, near) <= 40) return { text, near }
  })
  take("radius-filter", 200, (p, name, i) => {
    const radiusKm = [25, 50, 100, 250][i % 4]
    const near = jitter(p, radiusKm * (0.1 + 0.88 * next()))
    if (km(p, near) <= radiusKm) return { text: name.slice(0, pick([2, 3, 4])).trimEnd(), near, radiusKm }
  })
  return groups
}

const tuning = build(false), sealed = build(true)
const ids = new Set([...tuning.values()].flat().map(r => r.city.id))
if ([...sealed.values()].flat().some(r => ids.has(r.city.id))) throw Error("Overlapping targets")
const groups = held ? sealed : tuning
const nested = resolve(dir, "packages/autocomplete/index.js")
const sdk: Autocomplete = await import(pathToFileURL(existsSync(nested) ? nested : resolve(dir, "index.js")).href)
if (typeof sdk.suggest !== "function" || !("createAutocomplete" in sdk)) throw Error("Expected standalone autocomplete SDK")
async function ask({ text, near, radiusKm }: Case) {
  try {
    return await sdk.suggest(text, { limit: 5, near, radiusKm })
  } catch (error) {
    if (held) throw Error("Held suggest call failed")
    throw error
  }
}
function duplicate(a: Suggestion, b: Suggestion) {
  return a.id === b.id || (a.kind === b.kind && a.country === b.country && fold(a.name) === fold(b.name) && km(a, b) <= 2)
}
function validSpan(span: readonly number[], name: string) {
  const [start, end] = span
  return span.length === 2 && Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && start < end && end <= name.length && name.slice(start, end).isWellFormed()
}

console.log(held ? "held" : "tuning", "• 2,000 distinct targets per split, 0 shared GeoNames IDs")
const table: Record<string, object> = {}
let sum = 0, violations = 0
for (const [group, rows] of groups) {
  const times: number[] = []
  let first = 0, found = 0, rr = 0, radius = 0, spans = 0, duplicates = 0
  for (const row of rows.slice(0, 25)) await ask(row)
  for (const row of rows) {
    const start = performance.now()
    const hits = await ask(row)
    times.push(performance.now() - start)
    const p = row.city
    const names = new Set([p.name, p.ascii, ...p.aliases].map(fold))
    const top = hits.slice(0, 5)
    const rank = 1 + top.findIndex(h => h.kind === "town" && h.country === p.country && km(p, h) <= 25 && names.has(fold(h.name)))
    first += +(rank === 1)
    if (rank) {
      found++
      rr += 1 / rank
    } else if (misses) {
      console.log(group, row.text, "wanted", p.name, regions.get(p.country + "." + p.region) ?? "", p.country)
    }
    for (const h of hits) {
      if (row.radiusKm && !(km(row.near!, h) <= row.radiusKm + 0.5 && h.distanceKm! <= row.radiusKm + 0.5)) radius++
      for (const span of h.highlights ?? []) if (!validSpan(span, h.name)) spans++
    }
    duplicates += top.filter((h, i) => top.slice(0, i).some(other => duplicate(h, other))).length
  }
  times.sort((a, b) => a - b)
  const n = rows.length
  const percentile = (q: number) => times[Math.ceil(n * q) - 1].toFixed(3)
  const pct = (k: number) => (100 * k / n).toFixed(2) + "%"
  table[group] = { n, "top@1": pct(first), "top@5": pct(found), "MRR@5": (rr / n).toFixed(6),
    radius, spans, duplicates, p50ms: percentile(0.5), p95ms: percentile(0.95) }
  if (group !== "radius-filter") sum += rr / n
  violations += radius + spans + duplicates
}
console.table(table)
console.log("Picker Composite (mean ranking MRR@5 − violations/2000):", (sum / 5 - violations / 2000).toFixed(6))
if (violations) process.exitCode = 1
