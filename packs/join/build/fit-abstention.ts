// node packs/join/build/fit-abstention.ts [write]
// All examples are tuning searches. Report acceptance at the SDK's actual cutoffs, before rounding.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { cases, moreCases, isHeld as outsideHeld } from "../../../bench/cases.ts"
import { fold, random } from "../../../bench/noise.ts"
import { rows, isHeld } from "../../test/rows.ts"
import { abstentionFeatures, calibrate, kilometres, type GateAnswer } from "../choose.ts"
import { open } from "../index.ts"
import { ABSTENTION } from "../weights.ts"

if (process.argv.slice(2).some((arg) => arg !== "write")) throw new Error("Usage: node packs/join/build/fit-abstention.ts [write]")

type Truth = { lat: number; lng: number; km?: number }
type Search = { query: string; country: string } & Truth
type Sample = { group: string; text: string; positive: boolean; answer?: GateAnswer; right: boolean }
type Blank = { text: string }
// The same split as bench/blanks.ts, including its punctuation-only fallback.
function tuningBlank({ text }: Blank) {
  const digest = createHash("sha256").update(`blanks:${fold(text) || text}`).digest()
  return digest[0] % 2 === 0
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
  const result: string[] = []
  for (let i = 0; i < 100; i++) {
    const date = `${digits(2)}${String(1 + (i % 12)).padStart(2, "0")}${String(1 + (i % 28)).padStart(2, "0")}`
    result.push(date, `${digits(3)}-${digits(3)}-${digits(4)}`, `${words[i % words.length]} ${digits(5)}`, `M${digits(2)} ${digits(5)}`)
    result.push(Array.from({ length: 5 + (i % 5) }, () => String.fromCharCode(97 + Math.floor(rand() * 26))).join(""))
  }
  return result
}

async function collect() {
  const { inspect } = await open()
  const samples: Sample[] = []
  function add(group: string, text: string, truth?: Truth, country?: string) {
    const answer = inspect(text, { country })[0]
    const right = !!truth && !!answer && kilometres(truth, answer) <= (truth.km ?? 25)
    samples.push({ group, text, positive: !!truth, answer, right })
    return answer
  }
  for (const name of ["blanks", "blanks-more"]) {
    const set: { nonplaces: Blank[]; places: (Blank & Truth)[] } = JSON.parse(read(`bench/${name}.json`))
    for (const { text } of set.nonplaces.filter(tuningBlank)) add(name, text)
    for (const row of set.places.filter(tuningBlank)) add(`${name} real`, row.text, row)
    console.log(name, samples.length)
  }
  for (const text of synthetic()) {
    const hit = add("synthetic", text)
    if (hit) add("synthetic given", text, undefined, hit.country)
  }
  const positives = (group: string, source: Search[], every: number, given = false) => {
    for (let i = 0; i < source.length; i += every) {
      const row = source[i]
      add(group, row.query, row)
      if (given) add(group + " given", row.query, row, row.country)
    }
    console.log(group, samples.length)
  }
  positives("addresses", examples("data/addresses/tuning.jsonl"), 8, true)
  const regional = rows.filter((row) => !isHeld(row))
  positives("regional", regional, 8, true)
  positives("world", examples("data/world/addresses-tuning.jsonl"), 5)
  positives("sights", examples("data/world/sights-tuning.jsonl"), 5)
  const outside = [...cases, ...moreCases()].filter((row) => !outsideHeld(row.query) && !row.kind.startsWith("reverse"))
  for (let i = 0; i < outside.length; i += 6) add("outside", outside[i].query, outside[i].truth)
  return samples
}

const hidden = 8
const cutoff = (a: GateAnswer) => (a.isGivenCountry ? 0.05 : 0.2)
const samples = await collect()

function fit(samples: Sample[]) {
  const rand = random("join:fit")
  // The gate can only lower confidence. Train on decisions it can change and protect the
  // correctly located positives, giving the small lookalike sets extra weight.
  const train = samples.flatMap(({ answer, positive, right, text, group }) => {
    if (!answer || answer.confidence < cutoff(answer) || (positive && !right)) return []
    // Sights and outside searches often name a place indirectly, much like the hard negatives.
    const weight = group.startsWith("blanks") ? (positive ? 15 : 4) :
      group === "sights" || group === "outside" ? 3 : positive ? 1 : 2
    return [{ x: abstentionFeatures(text, answer), y: +positive, weight }]
  })
  // Each unit stores input weights (including bias) followed by its output weight.
  // Use seeded shuffles and Adam on weighted binary cross-entropy.
  const width = train[0].x.length
  const weightIndex = (unit: number) => unit * (width + 1)
  const w = Float64Array.from({ length: hidden * (width + 1) }, () => 0.5 * (rand() - 0.5))
  const m = new Float64Array(w.length), v = m.slice(), g = m.slice(), h = new Float64Array(hidden)
  let step = 0
  for (let epoch = 0; epoch < 100; epoch++) {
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
      const rate = (0.022 * Math.sqrt(1 - 0.999 ** step)) / (1 - 0.9 ** step)
      for (let j = 0; j < w.length; j++) {
        m[j] = 0.9 * m[j] + 0.1 * g[j]
        v[j] = 0.999 * v[j] + 0.001 * g[j] * g[j]
        w[j] += (rate * m[j]) / (Math.sqrt(v[j]) + 1e-8)
      }
    }
  }
  return [...w].map((n) => +n.toFixed(4))
}

const weights = fit(samples)
const same = weights.length === ABSTENTION.length && weights.every((w, i) => w === ABSTENTION[i])
console.log(`${samples.length} tuning examples. Fitted weights ${same ? "match" : "differ from"} weights.ts.`)
for (const [group, of] of Map.groupBy(samples, (row) => row.group)) {
  const before = of.filter(({ right, answer, positive }) => (!positive || right) && answer && answer.confidence >= cutoff(answer))
  const after = before.filter(({ text, answer }) => answer && calibrate(text, answer, weights) >= cutoff(answer))
  const count = (n: number) => `${n}/${of.length} (${((100 * n) / of.length).toFixed(2)}%)`
  console.log(group, count(before.length), "->", count(after.length))
}
if (process.argv.includes("write")) {
  const path = new URL("../weights.ts", import.meta.url)
  const stride = weights.length / hidden
  const units = Array.from({ length: hidden }, (_, i) => weights.slice(i * stride, (i + 1) * stride).join(", "))
  const fitted = `export const ABSTENTION: number[] = [\n  ${units.join(",\n  ")},\n]`
  const source = readFileSync(path, "utf8")
  writeFileSync(path, source.replace(/export const ABSTENTION: number\[\] = \[[^\]]*\]/, fitted))
}
