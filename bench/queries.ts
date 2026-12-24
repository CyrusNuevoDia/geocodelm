// node bench/queries.ts <out dir> <train|dev|test>...   Writes the frozen benchmark. Rerunning gives identical files.
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm, loadPlaces, loadRegions, type Place } from "./places.ts"

const PER_SAMPLE = 500
const [out, ...splits] = process.argv.slice(2)

export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

function random(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

const places = loadPlaces()
const regions = loadRegions()
const countryNames = new Intl.DisplayNames("en", { type: "region" })

// The right answer to a bare string is its most populous claimant. Places are already sorted that way.
const claimant = new Map<string, Place>()
const sharedBy = new Map<string, number>()
const inRegion = new Map<string, number>()
const regionKey = (p: Place) => `${fold(p.ascii)}|${p.country}.${p.region}`
for (const p of places) {
  for (const s of new Set([p.name, p.ascii, ...p.aliases].map(fold))) if (s && !claimant.has(s)) claimant.set(s, p)
  sharedBy.set(fold(p.ascii), (sharedBy.get(fold(p.ascii)) ?? 0) + 1)
  inRegion.set(regionKey(p), (inRegion.get(regionKey(p)) ?? 0) + 1)
}

// Aliases split by folded string, so the same spelling never lands on both sides.
const splitOf = (folded: string) => {
  const h = createHash("sha256").update(`alias:${folded}`).digest()[0]
  return h < 26 ? "test" : h < 39 ? "dev" : "train"
}
const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const isCode = (s: string) => /^[A-Z]{2,4}$/.test(s)

type Alias = { place: Place; text: string; split: string }
const aliases: Alias[] = []
for (const place of places) {
  const seen = new Set([fold(place.name), fold(place.ascii)])
  for (const text of place.aliases) {
    const folded = fold(text)
    if (!folded || seen.has(folded)) continue
    seen.add(folded)
    aliases.push({ place, text, split: splitOf(folded) })
  }
}

const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
function typo(text: string, next: () => number): string {
  const chars = [...text]
  for (let edits = chars.length > 8 && next() < 0.4 ? 2 : 1; edits > 0; edits--) {
    const i = 1 + Math.floor(next() * (chars.length - 1))
    const row = KEYS.find((r) => r.includes(chars[i]))
    const kind = next()
    if (kind < 0.3) chars.splice(i, 1)
    else if (kind < 0.5) chars.splice(i, 0, chars[i])
    else if (kind < 0.75 && i + 1 < chars.length) [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]]
    else if (row) chars[i] = row[Math.max(0, row.indexOf(chars[i]) + (next() < 0.5 ? -1 : 1))] ?? row.at(-2)!
    else chars.splice(i, 1)
  }
  return chars.join("")
}

/** Half drawn evenly across candidates, half by population, without replacement. */
function sample<T>(items: T[], population: (t: T) => number, next: () => number) {
  const by = (key: (t: T) => number) =>
    items.map((t) => [key(t), t] as const).sort((a, b) => b[0] - a[0]).slice(0, PER_SAMPLE).map(([, t]) => t)
  return [
    ...by(() => next()).map((item) => ({ item, sample: "uniform" })),
    ...by((t) => Math.log(next()) / (population(t) + 1)).map((item) => ({ item, sample: "weighted" })),
  ]
}

/** Invented names from an order-3 letter model of real ones: they look like places but aren't. */
function fakeNames(count: number, next: () => number): string[] {
  const follow = new Map<string, string[]>()
  for (const p of places) {
    const s = `^^^${fold(p.ascii)}$`
    for (let i = 3; i < s.length; i++) {
      const context = s.slice(i - 3, i)
      follow.get(context)?.push(s[i]) ?? follow.set(context, [s[i]])
    }
  }
  const out = new Set<string>()
  while (out.size < count) {
    let s = "^^^"
    while (!s.endsWith("$") && s.length < 30) {
      const options = follow.get(s.slice(-3))!
      s += options[Math.floor(next() * options.length)]
    }
    const name = s.slice(3).replace("$", "")
    if (name.length >= 6 && !claimant.has(name)) out.add(name)
  }
  return [...out]
}

function build(split: "dev" | "test") {
  const next = random(`geocodelm:${split}`)
  const rows: object[] = []
  const add = (kind: string, sample: string, query: string, p: Place) =>
    rows.push({ kind, sample, query, id: p.id, lat: p.lat, lng: p.lng })
  const pop = (p: Place) => p.population

  const winners = places.filter((p) => claimant.get(fold(p.ascii)) === p && fold(p.ascii).length >= 3)
  for (const { item, sample: s } of sample(winners, pop, next)) add("exact", s, fold(item.ascii), item)

  const shared = places.filter(
    (p) => sharedBy.get(fold(p.ascii))! > 1 && inRegion.get(regionKey(p)) === 1 && regions.has(`${p.country}.${p.region}`),
  )
  for (const { item: p, sample: s } of sample(shared, pop, next)) {
    const region = p.country === "US" && next() < 0.5 ? p.region : regions.get(`${p.country}.${p.region}`)!
    add("hinted", s, next() < 0.5 ? `${p.ascii}, ${region}` : `${p.ascii}, ${region}, ${countryNames.of(p.country)}`, p)
  }

  const usable = aliases.filter((a) => claimant.get(fold(a.text)) === a.place && fold(a.text).length >= 3)
  for (const [kind, wanted] of [["alias-known", "train"], ["alias-new", split]] as const)
    for (const latin of [true, false]) {
      const pool = usable.filter((a) => a.split === wanted && isLatin(a.text) === latin && !(kind === "alias-new" && isCode(a.text)))
      for (const { item, sample: s } of sample(pool, (a) => a.place.population, next))
        add(`${kind}-${latin ? "latin" : "other"}`, s, item.text, item.place)
    }

  const long = winners.filter((p) => fold(p.ascii).length >= 5)
  for (const { item, sample: s } of sample(long, pop, next)) {
    let query = typo(fold(item.ascii), next)
    // A typo that spells another real place has no wrong answer to give.
    for (let tries = 0; claimant.has(fold(query)) && tries < 20; tries++) query = typo(fold(item.ascii), next)
    if (!claimant.has(fold(query))) add("typo", s, query, item)
  }

  for (const query of fakeNames(2 * PER_SAMPLE, next)) rows.push({ kind: "fake", query })

  // A point near a real place. Truth is whichever place is nearest, often not the one we started from.
  for (const { item: p, sample: s } of sample(places, pop, next)) {
    const lat = Math.max(-89, Math.min(89, p.lat + (next() - 0.5) * 0.1))
    const lng = p.lng + (next() - 0.5) * 0.1
    let nearest = p
    let best = distanceKm(lat, lng, p.lat, p.lng)
    for (const q of places) {
      // A degree of latitude is over 111 km, so most places are ruled out without trigonometry.
      if (Math.abs(q.lat - lat) * 111 > best) continue
      const km = distanceKm(lat, lng, q.lat, q.lng)
      if (km < best) [nearest, best] = [q, km]
    }
    add("reverse", s, `${lat.toFixed(5)},${lng.toFixed(5)}`, nearest)
  }
  return rows
}

function write(name: string, rows: object[]) {
  writeFileSync(resolve(out, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
  console.log(`${name}.jsonl`, rows.length)
}

mkdirSync(out, { recursive: true })
for (const split of splits) {
  if (split === "train") {
    // Training reads these two files, never the raw data, which still contains the held-out aliases.
    write("places", places.map(({ aliases, ...p }) => ({ ...p, regionName: regions.get(`${p.country}.${p.region}`) ?? "" })))
    write("aliases", aliases.filter((a) => a.split === "train").map((a) => ({ id: a.place.id, text: a.text })))
  } else write(split, build(split as "dev" | "test"))
}
