// node evals/forward/queries.ts <out dir> <train|dev|test|release|dev-large|sealed>...   Writes the frozen benchmark. Rerunning gives identical files.
// dev-large and sealed are ten times dev and test, from the same pools with new seeds. They need datasets/geonames-all/populated.tsv and
// 12 GB of memory (node --max-old-space-size=12000). Nobody reads or scores sealed before the final audit.
// release is train plus the held-out aliases, for the package people install. Never score one with score.ts: it has seen the answers.
import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { createInterface } from "node:readline"
import { fold, random, typo } from "../noise.ts"
import { distanceKm, loadPlaces, loadRegions, type Place } from "../places.ts"

const SETS: Record<string, { pool: string; perSample: number }> = {
  dev: { pool: "dev", perSample: 500 },
  test: { pool: "test", perSample: 500 },
  "dev-large": { pool: "dev", perSample: 5000 },
  sealed: { pool: "test", perSample: 5000 },
}
// A draw of 5,000 by population reaches smaller places than a draw of 500. Weights undo that, so both sizes estimate the same number.
const USUAL = 500
const [out, ...splits] = process.argv.slice(2)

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

/** How likely the draw by population is to take each item when it takes `count`: 1 - exp(-size * t), with t set so they sum to count. */
function chances(sizes: number[], count: number) {
  let [low, high] = [0, 1]
  for (let step = 0; step < 100; step++) {
    const t = (low + high) / 2
    if (sizes.reduce((sum, size) => sum - Math.expm1(-size * t), 0) > count) high = t
    else low = t
  }
  return (size: number) => -Math.expm1(-size * low)
}

/** Half drawn evenly across candidates, half by population, without replacement. */
function sample<T>(items: T[], population: (t: T) => number, next: () => number, count: number) {
  const by = (key: (t: T) => number) =>
    items.map((t) => [key(t), t] as const).sort((a, b) => b[0] - a[0]).slice(0, count).map(([, t]) => t)
  const uniform = by(() => next()).map((item) => ({ item, sample: "uniform", weight: undefined as number | undefined }))
  const weighted = by((t) => Math.log(next()) / (population(t) + 1))
  if (count === USUAL) return [...uniform, ...weighted.map((item) => ({ item, sample: "weighted", weight: undefined }))]
  const sizes = items.map((t) => population(t) + 1)
  const [usual, here] = [chances(sizes, Math.min(USUAL, items.length - 1)), chances(sizes, Math.min(count, items.length - 1))]
  const weight = (t: T) => +(usual(population(t) + 1) / here(population(t) + 1)).toPrecision(4)
  return [...uniform, ...weighted.map((item) => ({ item, sample: "weighted", weight: weight(item) }))]
}

/** Invented names from an order-3 letter model of real ones: they look like places but aren't. */
function fakeNames(count: number, next: () => number, isReal: (folded: string) => boolean): string[] {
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
    if (name.length >= 6 && !isReal(name)) out.add(name)
  }
  return [...out]
}

/** Every settlement's names in the full GeoNames list, so an invented name or a typo in the large sets can't be a real village. */
async function allNames() {
  const names = new Set<string>()
  for await (const line of createInterface({ input: createReadStream(resolve(import.meta.dirname, "../../datasets/geonames-all/populated.tsv")) })) {
    const [, name, ascii, aliases] = line.split("\t", 4)
    for (const text of [name, ascii, ...aliases.split(",")]) {
      const folded = fold(text)
      if (folded.length >= 3 && !claimant.has(folded)) names.add(folded)
    }
  }
  return names
}

function build(split: string, villages: Set<string>) {
  const { pool: heldOut, perSample } = SETS[split]
  const isReal = (folded: string) => claimant.has(folded) || villages.has(folded)
  const next = random(`geocodelm:${split}`)
  const rows: object[] = []
  const add = (kind: string, { item: p, sample, weight }: { item: Place; sample: string; weight?: number }, query: string) =>
    rows.push({ kind, sample, query, id: p.id, lat: p.lat, lng: p.lng, weight })
  const pop = (p: Place) => p.population

  const winners = places.filter((p) => claimant.get(fold(p.ascii)) === p && fold(p.ascii).length >= 3)
  for (const drawn of sample(winners, pop, next, perSample)) add("exact", drawn, fold(drawn.item.ascii))

  const shared = places.filter(
    (p) => sharedBy.get(fold(p.ascii))! > 1 && inRegion.get(regionKey(p)) === 1 && regions.has(`${p.country}.${p.region}`),
  )
  for (const drawn of sample(shared, pop, next, perSample)) {
    const p = drawn.item
    const region = p.country === "US" && next() < 0.5 ? p.region : regions.get(`${p.country}.${p.region}`)!
    add("hinted", drawn, next() < 0.5 ? `${p.ascii}, ${region}` : `${p.ascii}, ${region}, ${countryNames.of(p.country)}`)
  }

  const usable = aliases.filter((a) => claimant.get(fold(a.text)) === a.place && fold(a.text).length >= 3)
  for (const [kind, wanted] of [["alias-known", "train"], ["alias-new", heldOut]] as const)
    for (const latin of [true, false]) {
      const pool = usable.filter((a) => a.split === wanted && isLatin(a.text) === latin && !(kind === "alias-new" && isCode(a.text)))
      for (const { item, ...drawn } of sample(pool, (a) => a.place.population, next, perSample))
        add(`${kind}-${latin ? "latin" : "other"}`, { ...drawn, item: item.place }, item.text)
    }

  const long = winners.filter((p) => fold(p.ascii).length >= 5)
  for (const drawn of sample(long, pop, next, perSample)) {
    const { item } = drawn
    let query = typo(fold(item.ascii), next)
    // A typo that spells another real place has no wrong answer to give.
    for (let tries = 0; isReal(fold(query)) && tries < 20; tries++) query = typo(fold(item.ascii), next)
    if (!isReal(fold(query))) add("typo", drawn, query)
  }

  for (const query of fakeNames(2 * perSample, next, isReal)) rows.push({ kind: "fake", query })

  // A point near a real place. Truth is whichever place is nearest, often not the one we started from.
  for (const drawn of sample(places, pop, next, perSample)) {
    const p = drawn.item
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
    add("reverse", { ...drawn, item: nearest }, `${lat.toFixed(5)},${lng.toFixed(5)}`)
  }
  return rows
}

function write(name: string, rows: object[]) {
  writeFileSync(resolve(out, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
  console.log(`${name}.jsonl`, rows.length)
}

mkdirSync(out, { recursive: true })
const villages = splits.some((split) => SETS[split]?.perSample > USUAL) ? await allNames() : new Set<string>()
for (const split of splits) {
  if (split === "train" || split === "release") {
    // Training reads these two files, never the raw data, which still contains the held-out aliases.
    write("places", places.map(({ aliases, ...p }) => ({ ...p, regionName: regions.get(`${p.country}.${p.region}`) ?? "" })))
    write("aliases", aliases.filter((a) => split === "release" || a.split === "train").map((a) => ({ id: a.place.id, text: a.text })))
  } else write(split, build(split, villages))
}
