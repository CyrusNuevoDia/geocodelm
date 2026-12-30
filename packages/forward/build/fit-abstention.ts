// Shared tuning set and abstention fitter. Run fit-weights.ts to reproduce weights.ts.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { fold, random, typo } from "../../../evals/noise.ts"
import { EVERYDAY, FIRST, LAST, PRODUCTS } from "../../../models/router/build/words.ts"
import { rows, isHeld } from "../../../evals/countries/test/rows.ts"
import { abstentionFeatures } from "../src/ranking.ts"
import { kilometres } from "../../core/src/places.ts"
import type { open } from "../src/local.ts"

type Truth = { lat: number; lng: number; km?: number }
type Search = Truth & { query: string; country?: string; kind?: string }
type Place = Truth & { id: number; name: string; population: number }
type Alias = { id: number; text: string }
export type Example = { group: string; text: string; truth?: Truth; country?: string }
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8")
const lines = <T>(path: string, every = 1): T[] => read(path).trimEnd().split("\n")
  .filter((_, i) => i % every === 0).map(line => JSON.parse(line))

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

export function examples() {
  const result: Example[] = []
  const add = (group: string, text: string, truth?: Truth, country?: string) => result.push({ group, text, truth, country })
  // Use the same query-level partition as evals/forward/blanks.ts, without its dev cutoff data.
  const tuning = ({ text }: { text: string }) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 0
  for (const file of ["blanks", "blanks-more"]) {
    const set: { nonplaces: { text: string }[]; places: (Truth & { text: string })[] } = JSON.parse(read(`evals/forward/${file}.json`))
    for (const row of set.nonplaces.filter(tuning)) add("blanks", row.text)
    for (const row of set.places.filter(tuning)) add("blanks real", row.text, row)
  }
  function searches(group: string, source: Search[], given = false) {
    for (const row of source) {
      add(group, row.query, row)
      if (given) add("given", row.query, row, row.country)
    }
  }
  searches("addresses", lines("datasets/addresses/tuning.jsonl", 6), true)
  searches("regional", rows.filter(r => !isHeld(r)).filter((_, i) => i % 6 === 0), true)
  searches("lookups", lines("datasets/world/lookups-tuning.jsonl", 4))
  searches("sights", lines("datasets/world/sights-tuning.jsonl", 3))
  searches("messy", lines("datasets/train/messy.jsonl", 75))
  const places = lines<Place>("datasets/train/places.jsonl")
  const byId = new Map(places.map(p => [p.id, p]))
  for (const alias of lines<Alias>("datasets/train/aliases.jsonl", 250)) {
    const p = byId.get(alias.id)
    if (p && alias.text.length >= 3 && alias.text !== p.name) add("aliases", alias.text, p)
  }
  const draw = random("join:typos")
  const cities: string[] = []
  for (const [i, p] of places.entries()) {
    if (p.population >= 250000) {
      add("towns", p.name.toLowerCase(), p)
      if (/^[A-Z][a-z]+$/.test(p.name)) cities.push(p.name)
    }
    if (i % 140 === 0 && p.name.length >= 5) add("typos", typo(p.name.toLowerCase(), draw), p)
  }
  for (const text of synthetic()) add("synthetic", text)
  for (const text of distractors(cities)) add("distractors", text)
  for (const text of formats()) add("formats", text)
  return result
}


// Give the scarce real-word negatives and ambiguous positives extra weight.
// The gate only lowers confidence, so omit wrong locations and already rejected hits.
const costs: Record<string, number> = {
  blanks: 600, "blanks real": 400, synthetic: 10, "synthetic given": 50, distractors: 25, formats: 12,
  regional: 8, given: 8, addresses: 100, lookups: 400, sights: 200, aliases: 90, typos: 90, messy: 80, towns: 6,
}
const hidden = 12, l2 = 0.01, epochs = 50
export function fitAbstention(rows: Example[], sdk: Awaited<ReturnType<typeof open>>) {
  const train: { x: number[]; y: number; weight: number }[] = []
  function add({ group, text, truth, country }: Example) {
    const answer = sdk.inspect(text, { country })[0]
    if (!answer) return
    if (group === "synthetic" && /\d/.test(text)) add({ group: "synthetic given", text, country: answer.country })
    if (answer.confidence < (country ? 0.05 : 0.2) || (truth && kilometres(truth, answer) > (truth.km ?? 25))) return
    train.push({ x: abstentionFeatures(text, answer), y: +!!truth, weight: costs[group] })
  }
  for (const row of rows) add(row)
  console.log("Abstention examples", train.length)
  const rand = random("join:fit")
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
