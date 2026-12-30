// node evals/forward/precision-recall.ts [dist-dir] [--held | --misses]
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import { FIRST, LAST } from "../../models/router/build/words.ts"
import { fold } from "../noise.ts"
import { distanceKm } from "../places.ts"
import { wilson } from "../stats.ts"

type Target = { lat: number; lng: number; km?: number }
type World = Target & { query: string; kind: string; doubt?: string | null }
type Example = { query: string; group: string; kind: string; target?: Target }
type Hit = Target & { confidence: number }
type Score = { shipped: boolean; cutoff: number; correct: boolean }
const halves = ["tuning", "held"] as const
type Half = typeof halves[number]
const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8")
const lines = <T>(file: string): T[] => read("../../datasets/world/" + file + ".jsonl").trimEnd().split("\n").map(line => JSON.parse(line))
const hash = (s: string) => createHash("sha256").update(s).digest("hex")
const key = (s: string) => fold(s) || s
const half = (digest: string) => halves[parseInt(digest.slice(0, 2), 16) % 2]
const blankHalf = (text: string) => half(hash("blanks:" + key(text)))

// Allocate proportional quotas by kind, assigning leftover seats by largest remainder.
function sample(rows: World[], used: Set<string>) {
  const pool = new Map<string, World>()
  for (const row of rows) {
    const id = hash(key(row.query))
    if (!row.doubt && !used.has(id) && !pool.has(id)) pool.set(id, row)
  }
  assert(pool.size >= 500)
  const groups = Map.groupBy([...pool.keys()].sort(), id => pool.get(id)!.kind)
  const strata = [...groups.values()].map(ids => {
    const quota = 500 * ids.length / pool.size
    return { ids, count: Math.floor(quota), remainder: quota % 1 }
  }).sort((a, b) => b.remainder - a.remainder)
  const extra = 500 - strata.reduce((n, s) => n + s.count, 0)
  return strata.flatMap(({ ids, count }, i) => ids.slice(0, count + Number(i < extra)).map(id => pool.get(id)!))
}

function* companies() {
  // The source has mailing addresses only. Take complete organization lines, never a substring of a street.
  const legal = /[\s,](?:ltd|limited|inc|incorporated|corp|corporation|gmbh|llc|llp|plc|ag|ab|sarl|srl|s\.?a|b\.?v|sp\.? z o\.?o|holdings|partners|technologies)\.?$/i
  for (const { addressLines, city } of lines<{ addressLines: string[]; city: string }>("companies")) {
    for (const line of addressLines) {
      const name = line.trim().replace(/^(?:c\s*[/.–-]\s*o|care of|chez|attn|office of)\s*[:. ]\s*/i, "")
      if (!legal.test(name) || !/^\p{L}[\p{L}\p{M} &.,'’()–-]+$/u.test(name)) continue
      if (/\b(?:floor|building|suite|street|road|avenue|boulevard|postcode|box|unit|rue|strasse)\b/i.test(name)) continue
      if (fold(name) !== fold(city) && fold(name.replace(legal, "")).length >= 2) yield name
    }
  }
}

function* junk() {
  yield* [
    "Remote (US)", "Hybrid - Flexible", "WFH", "Distributed Team", "EMEA", "APAC", "LATAM", "DACH",
    "Global", "Worldwide", "Anywhere", "N/A", "TBD", "Unknown", "None", "Pending", "Test Account",
    "Do Not Contact", "See Notes", "INV-2026-84721", "Order #90210", "Ticket 75008", "SKU-10001-BL",
    "Acct 44120", "PO 60601", "v2.14.3", "555-019-2834", "user@company.com", "https://example.org/paris",
    "2026-04-15", "1024 MB", "500 kg", "Senior Product Manager", "Account Executive", "Staff Engineer",
  ]
  for (const region of ["UK", "US", "EU", "Canada", "India", "Australia", "APAC", "EMEA", "LATAM", "North America"]) {
    yield* [`Remote - ${region}`, `Hybrid - ${region}`, `Sales Team ${region}`, `Distributed - ${region}`, `Work from home (${region})`]
  }
  for (const role of ["Product Manager", "Account Executive", "Data Analyst", "Software Engineer", "Solutions Architect",
    "Customer Success Manager", "Recruiter", "Sales Engineer", "UX Designer", "Marketing Manager"]) {
    for (const level of ["Junior", "Senior", "Lead", "Principal"]) yield level + " " + role
  }
  for (let i = 0; i < 28; i++) {
    const id = 10000 + (i * 7919 + 32187) % 90000
    yield* ["INV-2026-" + id, "Order #" + id, "Ticket " + id, "SKU-" + id + "-BL", "Acct " + id, "PO " + id,
      "v2." + i + ".3", "555-01" + i % 10 + "-" + String(id).slice(1), "user" + i + "@company.com",
      "https://example.org/accounts/" + id, "2026-04-" + String(i + 1).padStart(2, "0"), (i + 1) * 128 + " MB", (i + 1) * 25 + " kg"]
  }
  const names = FIRST.flatMap(first => LAST.map(last => first + " " + last))
  const people = new Map(names.map(name => [hash(key(name)), name]))
  for (const id of [...people.keys()].sort()) yield people.get(id)!
}

function dataset() {
  const sets: Record<Half, Example[]> = { tuning: [], held: [] }
  const used = new Set<string>()
  function add(split: Half, row: Example) {
    sets[split].push(row)
    used.add(hash(key(row.query)))
  }
  const bing = lines<World>("searches-held").filter(r => !r.doubt)
  assert.equal(bing.length, 2812)
  for (const row of bing) add("held", { query: row.query, group: "bing-searches", kind: row.kind, target: row })
  const reserved = new Set(used)
  let excluded = 0
  type Blank = { text: string; type: string }
  for (const file of ["blanks", "blanks-more"]) {
    const data: { places: (Blank & Target)[]; nonplaces: Blank[] } = JSON.parse(read("./" + file + ".json"))
    for (const row of data.places) {
      const split = blankHalf(row.text)
      if (split === "tuning" && reserved.has(hash(key(row.text)))) excluded++
      else add(split, { query: row.text, group: "blanks-places", kind: row.type, target: row })
    }
    for (const row of data.nonplaces)
      add(blankHalf(row.text), { query: row.text, group: "blanks-nonplaces", kind: row.type })
  }
  for (const split of ["held", "tuning"] as const) {
    for (const source of ["addresses", "sights", "lookups"]) {
      const rows = sample(lines<World>(source + "-" + split), used)
      assert.equal(rows.length, 500)
      for (const row of rows) add(split, { query: row.query, group: "world-" + source, kind: row.kind, target: row })
    }
  }

  const organizations = [...companies()]
  const values = [...junk()]
  const possible = new Set([...organizations, ...values].map(key))
  const places = new Set<string>()
  for (const line of read("../../datasets/geonames/cities500.txt").split("\n")) {
    const [, name, ascii, aliases] = line.split("\t", 4)
    if (!name) continue
    for (const s of [name, ascii, ...aliases.split(",")]) {
      const normalized = fold(s)
      if (possible.has(normalized)) places.add(normalized)
    }
  }
  for (const line of read("../../datasets/geonames/countryInfo.txt").split("\n"))
    if (line && !line.startsWith("#")) places.add(fold(line.split("\t")[4]))

  function negatives(group: string, candidates: string[], count: number) {
    const remaining = { tuning: count, held: count }
    for (const query of candidates) {
      const id = hash(key(query))
      const split = half(id)
      if (!remaining[split] || used.has(id) || places.has(key(query))) continue
      add(split, { query, group, kind: group })
      remaining[split]--
    }
    assert.equal(remaining.tuning + remaining.held, 0, group + " has too few distinct negatives")
  }
  negatives("real-companies", organizations, 400)
  negatives("saas-crm-junk", values, 300)
  const keys = (rows: Example[]) => new Set(rows.map(r => hash(key(r.query))))
  const all = [...sets.tuning, ...sets.held]
  assert(keys(sets.tuning).isDisjointFrom(keys(sets.held)), "Split overlap")
  assert(keys(all.filter(r => r.target)).isDisjointFrom(keys(all.filter(r => !r.target))), "Label overlap")
  console.log("Split overlap 0, positive/negative overlap 0. Tuning blanks excluded for Bing overlap:", excluded)
  return sets
}

const args = process.argv.slice(2)
const held = args.includes("--held")
const misses = args.includes("--misses")
const dirs = args.filter(arg => !arg.startsWith("-"))
if (dirs.length > 1 || args.length !== dirs.length + Number(held) + Number(misses) || (held && misses)) {
  console.error("usage: node evals/forward/precision-recall.ts [dist-dir] [--held | --misses]")
  process.exit(2)
}
const entry = isMainThread ? pathToFileURL(resolve(dirs[0] ?? "dist", "index.js")).href : workerData.entry
const thresholds = Array.from({ length: 19 }, (_, i) => (i + 1) / 20)

async function score(rows: Example[]) {
  const sdk = await import(entry)
  // Keep decoded packs resident. open().forward uses select too, but skips freeText preprocessing.
  const client = sdk.createGeocoder?.({ cacheBytes: 4e9 }) ?? (sdk.geocode ? sdk : await sdk.open())
  const geocode = (client.geocode ?? client.forward).bind(client)
  const scores: Score[] = []
  for (const { query, target } of rows) {
    // Accepted results already carry calibrated confidence. Recover suppressed hits for the lower thresholds.
    const shipped: Hit | null = await geocode(query)
    const hit: Hit | null = shipped ?? await geocode(query, { minConfidence: 0 })
    if (hit === null) {
      scores.push({ shipped: false, cutoff: -1, correct: false })
      continue
    }
    const { confidence, lat, lng } = hit
    assert(Number.isFinite(lat) && Number.isFinite(lng) && Number.isFinite(confidence) && confidence >= 0 && confidence <= 1)
    // select compares before rounding to hundredths. Resolve ties with the SDK itself.
    // Keep shipping separate because freeText can infer a country and lower its default.
    let cutoff = thresholds.findLast(t => t <= confidence) ?? 0
    if (cutoff && cutoff === confidence && !await geocode(query, { minConfidence: cutoff }))
      cutoff = thresholds.findLast(t => t < confidence) ?? 0
    scores.push({
      shipped: shipped !== null,
      cutoff,
      correct: !!target && distanceKm(target.lat, target.lng, lat, lng) <= (target.km ?? 25),
    })
  }
  return scores
}

async function run(rows: Example[]) {
  const workers = Math.min(14, availableParallelism())
  const batches = await Promise.all(Array.from({ length: workers }, (_, i) => new Promise<Score[]>((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { rows: rows.filter((_, j) => j % workers === i), entry } })
    worker.once("message", done)
    worker.once("error", fail)
    worker.once("exit", code => { if (code) fail(Error("Scoring worker failed")) })
  })))
  return rows.map((row, i) => ({ ...row, ...batches[i % workers][Math.floor(i / workers)] }))
}

type Result = Example & Score
const pct = (n: number, total: number) => (100 * n / total).toFixed(2) + "%"
function report(rows: Result[]) {
  const positives = rows.filter(r => r.target)
  const negatives = rows.filter(r => !r.target)
  const count = (set: Result[], threshold?: number) => set.filter(r => threshold === undefined ? r.shipped : r.cutoff >= threshold).length
  const hits = positives.filter(r => r.correct)
  console.log(held ? "held" : "tuning", "at 0.2, errors 0")
  console.log("group                    n    correct   accuracy     null    null%     FP    FP%   Wilson 95% CI")
  function print(label: string, set: Result[]) {
    const n = set.length
    const answered = count(set)
    const positive = !!set[0].target
    const correct = positive ? count(set.filter(r => r.correct)) : n - answered
    console.log(label.padEnd(21), String(n).padStart(4), String(correct).padStart(9), pct(correct, n).padStart(10),
      String(n - answered).padStart(8), pct(n - answered, n).padStart(8),
      positive ? "" : String(answered).padStart(6) + " " + pct(answered, n).padStart(6) + "   " + wilson(answered, n) + "%")
  }
  for (const group of ["blanks-places", "world-addresses", "world-sights", "world-lookups", "bing-searches", "blanks-nonplaces", "real-companies", "saas-crm-junk"]) {
    const set = rows.filter(r => r.group === group)
    if (!set.length) continue
    print(group, set)
    if (group === "bing-searches") for (const kind of ["town", "region", "point", "country"])
      print("  " + kind, set.filter(r => r.kind === kind))
  }
  print("All places", positives)
  print("All non-places", negatives)
  // A wrong location loses a true positive and contributes an incorrect prediction to precision.
  const tp = count(hits)
  console.log("Unified F1 @ 0.2", pct(2 * tp, positives.length + count(rows)))
  console.log("Overall Recall @ 0.2", pct(tp, positives.length))
  console.log("Overall Non-Place FP @ 0.2", pct(count(negatives), negatives.length))
  for (const limit of [2, 5]) {
    const threshold = thresholds.find(t => count(negatives, t) * 100 <= limit * negatives.length)
    console.log("Max Recall @ FP ≤ " + limit + ".0%", threshold === undefined ? "no feasible threshold" :
      pct(count(hits, threshold), positives.length) + " at " + threshold.toFixed(2) + " (FP " + pct(count(negatives, threshold), negatives.length) + ")")
  }
  if (misses) for (const r of rows)
    if (r.target ? !r.correct || !r.shipped : r.shipped)
      console.log(r.group, JSON.stringify(r.query), !r.shipped ? "null" : r.target ? "wrong location" : "false positive")
}

try {
  if (isMainThread) report(await run(dataset()[held ? "held" : "tuning"]))
  else parentPort!.postMessage(await score(workerData.rows))
} catch (error) {
  // Even parsing and SDK exceptions can include query text.
  console.error(held ? "Held benchmark failed. Discard this run." : error)
  process.exitCode = 1
}
