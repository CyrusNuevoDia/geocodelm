// node extras/postcodes/test/score.ts <module> [--data=<file>] [--held | --misses | --countries]
//
// <module> is a folder (its dist/index.js, index.ts or index.js) or a file that exports open(bytes). The bytes come from --data, or from the one
// .bin, .br or .gz file beside the module. A .br or .gz file is unpacked first, as a browser does.
// The cases come from build.ts, which runs by itself the first time.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import { distanceKm } from "../../../bench/places.ts"
import { fold, work, type Case, type Use } from "./files.ts"

const RIGHT_KM = 25 // as in bench/score.ts
const args = process.argv.slice(2)
const given = args.find((a) => !a.startsWith("--"))
const flag = (name: string) => args.includes(`--${name}`)
const held = flag("held")
if (!given || (held && (flag("misses") || flag("countries")))) {
  console.error("usage: node extras/postcodes/test/score.ts <module> [--data=<file>] [--held | --misses | --countries]")
  process.exit(2)
}

const path = resolve(given)
const file = statSync(path).isFile() ? path : ["dist/index.js", "index.ts", "index.js"].map((f) => resolve(path, f)).find(existsSync)
if (!file) throw new Error(`nothing to open in ${path}`)
const beside = readdirSync(dirname(file)).filter((f) => /\.(bin|br|gz)$/.test(f))
const dataFile = args.find((a) => a.startsWith("--data="))?.slice(7) ?? (beside.length === 1 ? resolve(dirname(file), beside[0]) : undefined)
const packed = dataFile ? readFileSync(dataFile) : undefined
const bytes = packed && (dataFile!.endsWith(".br") ? brotliDecompressSync(packed) : dataFile!.endsWith(".gz") ? gunzipSync(packed) : packed)

const from = `${work}/${held ? "held" : "tuning"}.jsonl`
if (!existsSync(from)) await import("./build.ts")
const cases: Case[] = readFileSync(from, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

type Answer = { kind: string; name: string; region?: string; country: string; lat: number; lng: number; confidence: number; start: number; end: number }
const { open } = await import(pathToFileURL(file).href)
const opened = performance.now()
const postcodes = await open(bytes && new Uint8Array(bytes))
console.log(`${given}, ${held ? "held" : "tuning"} half, ${cases.length} cases. Data ${packed ? `${(packed.length / 1000).toFixed(0)} KB` : "none passed"}, opened in ${(performance.now() - opened).toFixed(0)} ms`)

const away = (a: Answer, use: Use) => Math.min(...use.points.map(([lat, lng]) => distanceKm(a.lat, a.lng, lat, lng)))
/** An answer may sit on any of the code's rows or in their middle, since one code can cover a whole district. */
const middle = (use: Use): Use => ({ ...use, points: [...use.points, [0, 1].map((i) => use.points.reduce((sum, p) => sum + p[i], 0) / use.points.length) as [number, number]] })
const sameTown = (a: Answer, use: Use) => {
  const plain = (s: string) => ` ${fold(s).replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte")} `
  return use.names.some((name) => plain(a.name).includes(plain(name)) || plain(name).includes(plain(a.name)))
}
const isUse = (a: Answer, use: Use) =>
  a.country === use.country && (use.points.length ? away(a, middle(use)) <= RIGHT_KM : true)

function faultIn(answers: Answer[], text: string): string | undefined {
  if (!Array.isArray(answers)) return "the answer is not a list"
  for (const [i, a] of answers.entries()) {
    if (a.kind !== "postcode") return `kind is ${a.kind}`
    if (typeof a.name !== "string" || !a.name) return "no name"
    if (!/^[A-Z]{2}$/.test(a.country)) return `country is ${a.country}`
    if (!(Math.abs(a.lat) <= 90 && Math.abs(a.lng) <= 180)) return `the point is ${a.lat},${a.lng}`
    if (!(a.confidence >= 0 && a.confidence <= 1)) return `confidence is ${a.confidence}`
    if (!(Number.isInteger(a.start) && Number.isInteger(a.end) && a.start >= 0 && a.start < a.end && a.end <= text.length)) return `start and end are ${a.start} and ${a.end}`
    if (i && a.confidence > answers[i - 1].confidence) return "not sorted by confidence"
  }
}

type Tally = { total: number; right: number; read: number; possible: number; close: number; town: number; named: number; positive: boolean }
const kinds = new Map<string, Tally>()
const perCountry = new Map<string, [number, number]>()
const faults = new Map<string, number>()
const misses = new Map<string, string[]>()
let spent = 0

for (const c of cases) {
  const tally = kinds.get(c.kind) ?? kinds.set(c.kind, { total: 0, right: 0, read: 0, possible: 0, close: 0, town: 0, named: 0, positive: c.uses.length > 0 }).get(c.kind)!
  tally.total++
  if (c.inFile !== false) tally.possible++
  let answers: Answer[] = []
  let fault: string | undefined
  const started = performance.now()
  try {
    answers = await postcodes.find(c.text, c.options ?? {})
    spent += performance.now() - started
    fault = faultIn(answers, c.text)
  } catch (error) {
    // The message could quote a held search.
    fault = held ? "it threw" : `it threw ${error}`
  }
  if (fault) {
    faults.set(fault, (faults.get(fault) ?? 0) + 1)
    if (!Array.isArray(answers) || fault.startsWith("it threw")) answers = []
  }
  const [first] = answers
  const readRight = (a: Answer) => a.start >= c.outer![0] && a.start <= c.core![0] && a.end >= c.core![1] && a.end <= c.outer![1]
  let right: boolean
  if (!c.uses.length) right = !fault && answers.length === 0
  else {
    const use = first && (c.accept === "any" ? c.uses : c.uses.slice(0, 1)).find((use) => isUse(first, use))
    right = !!use && (use.points.length > 0 || readRight(first)) && (!c.strict || answers.every(readRight))
    if (first && readRight(first)) tally.read++
    if (use && use.points.length && away(first, middle(use)) <= (c.kind.startsWith("bare") ? 2 : 10)) tally.close++
    if (c.uses[0].names.length) {
      tally.named++
      if (use && sameTown(first, use)) tally.town++
    }
  }
  if (right) tally.right++
  else {
    const list = misses.get(c.kind) ?? misses.set(c.kind, []).get(c.kind)!
    list.push(`${JSON.stringify(c.text)} ${c.options ? JSON.stringify(c.options) : ""} -> ${first ? `${first.name}, ${first.country} [${c.text.slice(first.start, first.end)}]` : "nothing"}${c.uses.length ? `, wanted ${c.uses[0].names[0] ?? "somewhere"}, ${c.uses[0].country}` : ""}`)
  }
  if (c.kind.startsWith("bare code, country")) {
    const score = perCountry.get(c.uses[0].country) ?? perCountry.set(c.uses[0].country, [0, 0]).get(c.uses[0].country)!
    score[0] += +right
    score[1]++
  }
}

/** Wilson's 95% range. */
function range(right: number, total: number): string {
  const z = 1.96, p = right / total, spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total)), scale = 1 + (z * z) / total
  return [Math.max(0, p + (z * z) / (2 * total) - spread) / scale, (p + (z * z) / (2 * total) + spread) / scale].map((v) => (100 * v).toFixed(1).padStart(5)).join(" to ")
}
const percent = (n: number, of: number) => (of ? ((100 * n) / of).toFixed(1) : "-").padStart(7)
const row = (label: string, t: Tally) =>
  `${label.padEnd(52)}${percent(t.right, t.total)}   ${range(t.right, t.total)}  ${String(t.total).padStart(5)}${t.positive ? `${percent(t.possible, t.total)}${percent(t.close, t.total)}${percent(t.town, t.named)}${percent(t.read, t.total)}` : ""}`
const groups = [["Finds the postcode", true], ["Stays quiet when there is none", false]] as const
const means = groups.map(([title, positive]) => {
  const of = [...kinds].filter(([, t]) => t.positive === positive)
  console.log(`\n${title.padEnd(52)}  right   95% range        cases${positive ? " in file  close   town   read" : ""}`)
  for (const [kind, t] of of) console.log(row(kind, t))
  const mean = of.reduce((sum, [, t]) => sum + (100 * t.right) / t.total, 0) / of.length
  console.log(`${"mean of these kinds".padEnd(52)}${mean.toFixed(1).padStart(7)}`)
  return mean
})
if (!held) console.log("in file: the most a module built on this file can get. close: within 10 km, or 2 km for bare codes. town: the right name. read: start and end are right.")
console.log(`\nfound + quiet - 100 = ${(means[0] + means[1] - 100).toFixed(1)}   (0 for a module that never answers, and at best 0 for one that always does)`)
console.log(`${((1000 * spent) / cases.length).toFixed(0)} µs a search on this machine`)
if (faults.size) console.log(`\nBreaks the interface, ${[...faults.values()].reduce((a, b) => a + b, 0)} times:\n  ${[...faults].slice(0, 8).map(([what, n]) => `${what} (${n})`).join("\n  ")}`)
if (flag("countries")) console.log(`\nBare codes with the country given, right of all\n${[...perCountry].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([code, [right, total]]) => `${code} ${right}/${total}`).join("  ")}`)
if (flag("misses")) for (const [kind, list] of misses) console.log(`\n${kind}: ${list.length} wrong\n  ${list.slice(0, 40).join("\n  ")}`)
