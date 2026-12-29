// [DIST=/path/to/build] node packs/join/build/fit-abstention.ts [write]
// All examples are tuning searches. Report acceptance at the SDK's actual cutoffs, before rounding.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { cases, moreCases, isHeld as outsideHeld } from "../../../bench/cases.ts"
import { fold, random } from "../../../bench/noise.ts"
import { EVERYDAY, FIRST, LAST, PRODUCTS } from "../../router/build/words.ts"
import { rows, isHeld } from "../../test/rows.ts"
import { abstentionFeatures, kilometres, type GateAnswer } from "../choose.ts"
import { confidenceFor } from "../geocoder.ts"
import type { open } from "../index.ts"
import { ABSTENTION } from "../weights.ts"

if (process.argv.slice(2).some((arg) => arg !== "write")) throw new Error("Usage: node packs/join/build/fit-abstention.ts [write]")

type Truth = { lat: number; lng: number; km?: number }
type Search = { query: string; country: string; kind: string } & Truth
type Sample = { key: string; fold: number; group: string; text: string; positive: boolean; answer?: GateAnswer; right: boolean }
type Blank = { text: string }
// The same split as bench/blanks.ts, including its punctuation-only fallback.
const normalized = (text: string) => fold(text) || text
const identity = (text: string) => createHash("sha256").update(normalized(text)).digest("hex")
function blankHeld({ text }: Blank) {
  const digest = createHash("sha256").update(`blanks:${normalized(text)}`).digest()
  return digest[0] % 2 === 1
}
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8")
const examples = (path: string): Search[] =>
  read(path)
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))

function synthetic() {
  const rand = random("join:nonplaces")
  const digits = (n: number) => String(Math.floor(rand() * 10 ** n)).padStart(n, "0")
  const words = ["client", "order", "invoice", "model", "receipt", "product", "ticket", "password", "serial"]
  const result = [...PRODUCTS, ...EVERYDAY]
  const pick = (list: string[]) => list[Math.floor(rand() * list.length)]
  for (let i = 0; i < 100; i++) {
    const date = `${digits(2)}${String(1 + (i % 12)).padStart(2, "0")}${String(1 + (i % 28)).padStart(2, "0")}`
    result.push(date, `${digits(3)}-${digits(3)}-${digits(4)}`, `${words[i % words.length]} ${digits(5)}`, `M${digits(2)} ${digits(5)}`)
    result.push(Array.from({ length: 5 + (i % 5) }, () => String.fromCharCode(97 + Math.floor(rand() * 26))).join(""))
  }
  // A familiar place inside a person or product name is weak evidence.
  // Vary the case of labels too, including before an otherwise valid postcode.
  for (let i = 0; i < 300; i++) {
    const label = pick(words)
    result.push(pick(FIRST) + " " + pick(LAST), label[0].toUpperCase() + label.slice(1) + " " + digits(5))
    result.push(Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(rand() * 26))).join(""))
  }
  return result
}

// Generate person and product names that contain a real place, plus code-like inputs.
function* distractors(cities: string[]) {
  const rand = random("join:distractors")
  const pick = (list: string[]) => list[Math.floor(rand() * list.length)]
  const nouns = EVERYDAY.filter(w => /^[a-z]{4,}$/.test(w))
  for (let i = 0; i < 200; i++) {
    yield pick(cities) + " " + pick(LAST)
    yield pick(cities) + " " + pick(nouns)
  }
  for (let i = 0; i < 80; i++) {
    const letters = Array.from({ length: 2 + i % 3 }, () => String.fromCharCode(97 + Math.floor(rand() * 26))).join("")
    yield "<" + letters + ">"
    yield "=" + letters.toUpperCase() + "(A1,B2)"
  }
}

function* formats() {
  const draw = random("join:units")
  const units = ["MB", "GB", "TB", "MHz", "kW", "kg", "cm", "mg", "ml", "lb"]
  for (let i = 0; i < 150; i++) {
    const number = i % 2 ? 2 ** (i % 14) : 1 + Math.floor(draw() * 999)
    const noun = EVERYDAY[Math.floor(draw() * EVERYDAY.length)]
    const initial = Array.from({ length: 2 + i % 3 }, () => String.fromCharCode(65 + Math.floor(draw() * 26))).join("")
    yield number + " " + units[i % units.length] + (i % 3 ? "" : " " + initial)
    yield initial + " " + noun
  }
}

// Only split membership and a digest of the input enter the exclusion pass. Never
// inspect an answer or use a label from the other half, even via a different corpus.
function split() {
  const excluded = new Set<string>()
  function tuning<T>(source: T[], text: (row: T) => string, held: (row: T) => boolean) {
    return source.filter((row) => {
      if (!held(row)) return true
      excluded.add(identity(text(row)))
      return false
    })
  }
  const blanks = ["blanks", "blanks-more"].map((name) => {
    const set: { nonplaces: Blank[]; places: (Blank & Truth)[] } = JSON.parse(read(`bench/${name}.json`))
    return {
      name,
      negatives: tuning(set.nonplaces, b => b.text, blankHeld),
      positives: tuning(set.places, b => b.text, blankHeld),
    }
  })
  const regional = tuning(rows, r => r.query, isHeld)
  const outside = tuning([...cases, ...moreCases()], r => r.query, r => outsideHeld(r.query))
  return { excluded, blanks, regional, outside }
}

async function collect() {
  const { excluded, blanks, regional, outside } = split()
  const entry = process.env.DIST ? pathToFileURL(resolve(process.env.DIST, "index.js")) : new URL("../index.ts", import.meta.url)
  const sdk: { open: typeof open } = await import(entry.href)
  const { inspect } = await sdk.open()
  const samples: Sample[] = []
  let skipped = 0
  function add(group: string, text: string, truth?: Truth | string, country?: string) {
    const key = identity(text)
    if (excluded.has(key)) {
      skipped++
      return
    }
    const answer = inspect(text, { country })[0]
    const right = !!answer && !!truth && (typeof truth === "string" ? answer.country === truth : kilometres(truth, answer) <= (truth.km ?? 25))
    samples.push({ group, text, key, fold: parseInt(key.slice(0, 8), 16) % 5, positive: !!truth, answer, right })
    return answer
  }
  function withLowercase(group: string, text: string, truth: Truth | string) {
    add(group, text, truth)
    add(group + " lowercase", text.toLowerCase(), truth)
  }
  for (const { name, negatives, positives } of blanks) {
    for (const { text } of negatives) add("blanks", text)
    for (const row of positives) add("blanks real", row.text, row)
    console.log(name, samples.length)
  }
  for (const text of synthetic()) {
    const hit = add("synthetic", text)
    if (hit && /\d/.test(text)) add("synthetic given", text, undefined, hit.country)
  }
  const positives = (group: string, source: Search[], every: number, copy?: "given" | "lowercase") => {
    for (let i = 0; i < source.length; i += every) {
      const row = source[i]
      if (copy === "lowercase") withLowercase(group, row.query, row)
      else add(group, row.query, row)
      if (copy === "given") add(group + " given", row.query, row, row.country)
    }
    console.log(group, samples.length)
  }
  positives("addresses", examples("data/addresses/tuning.jsonl"), 8, "given")
  const region = (r: typeof regional[number]) => r.kind === "state alone" || r.kind === "region"
  positives("regional", regional.filter(r => !region(r)), 8, "given")
  positives("regions", regional.filter(region), 1, "given")
  positives("world", examples("data/world/addresses-tuning.jsonl"), 5)
  positives("sights", examples("data/world/sights-tuning.jsonl"), 5, "lowercase")
  // Canonical GeoNames spellings alone miss translated and transliterated names.
  const lookups = examples("data/world/lookups-tuning.jsonl")
  positives("area names", lookups.filter(r => r.kind === "area"), 2, "lowercase")
  positives("town names", lookups.filter(r => r.kind === "town"), 2, "lowercase")
  const forward = outside.filter(r => !r.kind.startsWith("reverse"))
  for (let i = 0; i < forward.length; i += 6) add("outside", forward[i].query, forward[i].truth)

  // GeoNames supplies no centre for admin1. Check the country separately from
  // whether the gate kept the answer. Use the coordinate labels where available.
  for (const line of read("data/geonames/admin1CodesASCII.txt").trimEnd().split("\n")) {
    const [code, name] = line.split("\t")
    withLowercase("admin1", name, code.slice(0, 2))
  }
  for (const line of read("data/geonames/countryInfo.txt").trimEnd().split("\n")) {
    if (line.startsWith("#")) continue
    const [code, , , , name] = line.split("\t")
    if (code !== "AN" && code !== "CS") withLowercase("countries", name, code)
  }
  const cities: string[] = []
  const encoding: { query: string; lat: number; lng: number }[] = []
  for (const line of read("data/geonames/cities500.txt").trimEnd().split("\n")) {
    const c = line.split("\t")
    if (+c[14] < 250_000 || c[7] === "PPLX") continue
    withLowercase("towns", c[1], { lat: +c[4], lng: +c[5] })
    if (/^[A-Z][a-z]+$/.test(c[1])) cities.push(c[1])
    if (/^[\p{Script=Latin} ]+$/u.test(c[1]) && /[^\x00-\x7f]/.test(c[1])) {
      encoding.push({ query: Buffer.from(c[1]).toString("latin1"), lat: +c[4], lng: +c[5] })
    }
  }

  positives("lookup sights", lookups.filter(r => r.kind === "sight"), 3, "lowercase")
  for (const text of distractors(cities)) add("distractors", text)
  // A UTF-8 name read as Latin-1 can look like two unrelated tokens.
  for (const row of encoding) add("encoding", row.query, row)
  for (const text of formats()) add("formats", text)

  const overlap = new Set(samples.map(r => r.key)).intersection(excluded).size
  console.log(`Cross-corpus held overlap (blanks, regional, outside): ${overlap}, skipped ${skipped} candidates`)
  if (overlap) throw Error("Split isolation failed")
  return samples
}

const hidden = 4, l2 = 0.001, epochs = 40
// Weight the scarce ambiguous cases more than straightforward gazetteer matches.
const costs: Record<string, number> = {
  blanks: 256, "blanks real": 24, synthetic: 3, "synthetic given": 6,
  countries: 6, admin1: 3, distractors: 16, formats: 8, encoding: 3, regional: 3,
  addresses: 4, "addresses given": 4, "area names": 12, "town names": 8,
  sights: 40, "lookup sights": 8, outside: 8,
}
const cutoff = (a: GateAnswer) => (a.isGivenCountry ? 0.05 : 0.2)
const samples = await collect()

function fit(samples: Sample[]) {
  const rand = random("join:fit")
  // The gate can only lower confidence. Train on decisions it can change and protect the
  // correctly located positives, giving the small lookalike sets extra weight.
  const train = samples.flatMap(({ answer, positive, right, text, group }) => {
    if (!answer || answer.confidence < cutoff(answer) || (positive && !right)) return []
    return [{ x: abstentionFeatures(text, answer), y: +positive, weight: costs[group.replace(/ lowercase$/, "")] ?? 1 }]
  })
  // Each unit stores input weights (including bias) followed by its output weight.
  // Use seeded shuffles and Adam on weighted binary cross-entropy.
  const width = train[0].x.length
  const weightIndex = (unit: number) => unit * (width + 1)
  const w = Float64Array.from({ length: hidden * (width + 1) }, () => 0.5 * (rand() - 0.5))
  const m = new Float64Array(w.length), v = m.slice(), g = m.slice(), h = new Float64Array(hidden)
  let step = 0
  for (let epoch = 0; epoch < epochs; epoch++) {
    const learningRate = 0.022 * (1 + Math.cos(Math.PI * epoch / epochs)) / 2
    for (let i = train.length - 1; i; i--) {
      const j = Math.floor(rand() * (i + 1)), prev = train[i]
      train[i] = train[j]
      train[j] = prev
    }
    for (let at = 0; at < train.length; at += 128) {
      g.fill(0)
      for (let i = at; i < Math.min(train.length, at + 128); i++) {
        const { x, y, weight } = train[i]
        let logit = 0
        for (let u = 0; u < hidden; u++) {
          const base = weightIndex(u)
          let z = 0
          for (let k = 0; k < width; k++) z += w[base + k] * x[k]
          h[u] = Math.tanh(z)
          logit += h[u] * w[base + width]
        }
        const d = weight * (y - 1 / (1 + Math.exp(-logit)))
        for (let u = 0; u < hidden; u++) {
          const base = weightIndex(u), delta = d * w[base + width] * (1 - h[u] * h[u])
          g[base + width] += d * h[u]
          for (let k = 0; k < width; k++) g[base + k] += delta * x[k]
        }
      }
      step++
      const rate = (learningRate * Math.sqrt(1 - 0.999 ** step)) / (1 - 0.9 ** step)
      for (let j = 0; j < w.length; j++) {
        // Gradient of mean weighted log likelihood minus L2, excluding input biases.
        g[j] /= Math.min(128, train.length - at)
        if (j % (width + 1)) g[j] -= l2 * w[j]
        m[j] = 0.9 * m[j] + 0.1 * g[j]
        v[j] = 0.999 * v[j] + 0.001 * g[j] * g[j]
        w[j] += (rate * m[j]) / (Math.sqrt(v[j]) + 1e-8)
      }
    }
  }
  return [...w].map((n) => +n.toFixed(4))
}

// Keep duplicate spellings, countries and all appearances across sources together.
const folds = Array.from({ length: 5 }, (_, i) => {
  const train = samples.filter(r => r.fold !== i)
  const test = samples.filter(r => r.fold === i)
  const keys = new Set(train.map(r => r.key))
  if (!test.length || test.some(r => keys.has(r.key))) throw Error("Invalid validation fold")
  console.log(`Fold ${i + 1}: ${train.length} train, ${test.length} validation, zero shared query keys`)
  return fit(train)
})
const weights = fit(samples)
const same = weights.length === ABSTENTION.length && weights.every((w, i) => w === ABSTENTION[i])
console.log(`${samples.length} tuning examples. Fitted weights ${same ? "match" : "differ from"} weights.ts.`)
const failures: string[] = []
for (const [group, of] of Map.groupBy(samples, (row) => row.group)) {
  const before = of.filter(({ right, answer, positive }) => (!positive || right) && answer && answer.confidence >= cutoff(answer))
  const accepted = (r: Sample, w: number[]) => r.answer && confidenceFor(r.text, r.answer, w) >= cutoff(r.answer)
  const after = before.filter(r => accepted(r, weights))
  const cv = before.filter(r => accepted(r, folds[r.fold]))
  const count = (n: number) => `${n}/${of.length} (${((100 * n) / of.length).toFixed(2)}%)`
  const measure = !of[0].positive ? "false positives" : /^(admin1|countries)\b/.test(group) ? "correct country" : "within radius"
  console.log(group, measure, "before", count(before.length), "fit", count(after.length), "5-fold CV", count(cv.length))
  if (/^(admin1|countries|regions)\b/.test(group)) {
    console.log(group, "answered", count(of.filter(r => accepted(r, weights)).length), "5-fold CV", count(of.filter(r => accepted(r, folds[r.fold])).length))
  }
  if (group === "blanks" && cv.length > 0.045 * of.length) failures.push(group)
  if (of[0].positive) {
    const minRetention = /^(countries|admin1) lowercase$/.test(group) ? 0.995 :
      /^(area names|town names|lookup sights|sights)( lowercase)?$/.test(group) ? 0.98 : 0
    if (minRetention && (!before.length || cv.length < minRetention * before.length)) failures.push(group)
    const retained = (n: number) => `${n}/${before.length} (${(100 * n / before.length).toFixed(2)}%)`
    console.log(group, "correct answers retained", retained(after.length), "5-fold CV", retained(cv.length))
  }
}
if (failures.length) throw Error(`5-fold CV failed: ${failures.join(", ")}`)
if (process.argv.includes("write")) {
  const path = new URL("../weights.ts", import.meta.url)
  const stride = weights.length / hidden
  const units = Array.from({ length: hidden }, (_, i) => weights.slice(i * stride, (i + 1) * stride).join(", "))
  const fitted = `export const ABSTENTION: number[] = [\n  ${units.join(",\n  ")},\n]`
  const source = readFileSync(path, "utf8")
  writeFileSync(path, source.replace(/export const ABSTENTION: number\[\] = \[[^\]]*\]/, fitted))
}
