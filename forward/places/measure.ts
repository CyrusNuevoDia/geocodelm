// node --expose-gc forward/places/measure.ts <benchmark|release> <file> [sample=1]
//
// Checks a file made by build.ts: every stored name (or one in `sample`), real names it left out, invented names, speed and memory.
import { createReadStream, readFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"
import { createInterface } from "node:readline"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import { brotliCompressSync, constants } from "node:zlib"
import { random } from "../../bench/noise.ts"
import { distanceKm } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { forms, open } from "./reader.ts"

const REACH_KM = 25
const INVENTED = 200_000
const data = resolve(import.meta.dirname, "../../data")
const [which, file, ...rest] = process.argv.slice(2)
const option = { sample: "1", ...Object.fromEntries(rest.map((a) => a.split("="))) }

type Row = { name: string; lat: number; lng: number; region: string; bearers: number }
/** `plain` are the names for which `find` tries no other spelling, so that only the check bits decide. */
type Tally = { asked: number; answered: number; plain: number; plainAnswered: number; near: number; sameRegion: number; sameCountry: number; km: number[]; off: string[] }

if (!isMainThread) {
  const { find } = open(readFileSync(workerData.file))
  const tally: Tally = { asked: 0, answered: 0, plain: 0, plainAnswered: 0, near: 0, sameRegion: 0, sameCountry: 0, km: [], off: [] }
  for (const { name, lat, lng, region } of workerData.rows as Row[]) {
    tally.asked++
    const hit = find(name)
    if (!forms(name).length) tally.plain++, (tally.plainAnswered += +!!hit)
    const km = hit ? distanceKm(lat, lng, hit.lat, hit.lng) : Infinity
    if (km > REACH_KM && tally.off.length < 5) tally.off.push(JSON.stringify({ name, lat, lng, region, hit }))
    if (!hit) continue
    tally.answered++
    tally.near += +(km <= REACH_KM)
    tally.sameRegion += +(hit.region === region)
    tally.sameCountry += +(hit.country === region.slice(0, region.indexOf(".")))
    tally.km.push(km)
  }
  parentPort!.postMessage(tally)
} else await main()

async function ask(rows: Row[]): Promise<Tally> {
  const threads = availableParallelism()
  const parts = await Promise.all(
    Array.from({ length: threads }, (_, t) => rows.filter((_, i) => i % threads === t)).map(
      (part) => new Promise<Tally>((done, fail) => new Worker(import.meta.filename, { argv: process.argv.slice(2), workerData: { file, rows: part } }).once("message", done).once("error", fail)),
    ),
  )
  return parts.reduce((a, b) => ({
    asked: a.asked + b.asked, answered: a.answered + b.answered, plain: a.plain + b.plain, plainAnswered: a.plainAnswered + b.plainAnswered, near: a.near + b.near,
    sameRegion: a.sameRegion + b.sameRegion, sameCountry: a.sameCountry + b.sameCountry, km: a.km.concat(b.km), off: a.off.concat(b.off),
  }))
}

/** Names nobody bears, spelled like real ones: each letter follows the two before it as often as in the list. */
function invent(names: string[], known: Set<string>) {
  const after = new Map<string, string>()
  for (const name of names.slice(0, 200_000)) {
    const text = `  ${name}\n`
    for (let i = 2; i < text.length; i++) after.set(text.slice(i - 2, i), (after.get(text.slice(i - 2, i)) ?? "") + text[i])
  }
  const next = random("villages: invented names")
  const made = new Set<string>()
  while (made.size < INVENTED) {
    let text = "  "
    while (text.length < 40) {
      const letters = after.get(text.slice(-2))!
      const letter = letters[Math.floor(next() * letters.length)]
      if (letter === "\n") break
      text += letter
    }
    const name = text.trim()
    if (name.length > 3 && !known.has(name)) made.add(name)
  }
  return [...made]
}

async function main() {
  const percent = (a: number, b: number) => `${((100 * a) / b).toFixed(2)}%`
  // Memory and opening first, before anything else fills the heap.
  const memory = () => {
    globalThis.gc!()
    globalThis.gc!()
    const { heapUsed, arrayBuffers } = process.memoryUsage()
    return heapUsed + arrayBuffers
  }
  const bytes = new Uint8Array(readFileSync(file))
  const times: number[] = []
  const opened: ReturnType<typeof open>[] = []
  // The first ones compile the code, so they don't count towards memory.
  let before = 0
  for (let i = 0; i < 15; i++) {
    if (i === 5) before = memory()
    const from = performance.now()
    opened.push(open(bytes))
    times.push(performance.now() - from)
  }
  const held = (memory() - before) / 10
  const villages = opened[0]
  const first = times[0]
  const brotli = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_LGWIN]: 24 } }).length
  console.log(`${file}: ${villages.names} names, ${(brotli / 1000).toFixed(1)} KB with brotli, ${(bytes.length / 1000).toFixed(1)} KB open, plus ${(held / 1000).toFixed(0)} KB of memory`)
  console.log(`  opens in ${first.toFixed(1)} ms at first, ${times.sort((a, b) => a - b)[7].toFixed(1)} ms later`)

  const rows: Row[] = []
  for await (const line of createInterface({ input: createReadStream(`${data}/villages/${which}.tsv`) })) {
    const c = line.split("\t")
    rows.push({ name: c[0], lat: +c[1], lng: +c[2], region: c[3], bearers: +c[4] })
  }
  const stored = rows.slice(0, villages.names)
  const some = <T>(list: T[], most: number) => (list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.floor((i * list.length) / most)]))

  const back = await ask(stored.filter((_, i) => i % +option.sample === 0))
  back.km.sort((a, b) => a - b)
  console.log(`  stored names: ${back.asked} asked, ${percent(back.near, back.asked)} within ${REACH_KM} km (${back.asked - back.near} not), region right ${percent(back.sameRegion, back.asked)}, ${back.km[back.km.length >> 1].toFixed(1)} km off at the median, ${back.km.at(-1)!.toFixed(1)} at most`)
  for (const row of back.off.slice(0, 20)) console.log(`    ${row}`)
  const report = async (what: string, asked: Row[]) => {
    if (!asked.length) return
    const t = await ask(asked)
    console.log(`  ${what}: ${t.asked} asked, ${percent(t.answered, t.asked)} answered (${percent(t.plainAnswered, t.plain)} of the ${t.plain} with one spelling), ${percent(t.near, t.asked)} within ${REACH_KM} km`)
  }
  await report("real names left out", some(rows.slice(villages.names), 400_000))
  const nameless = (name: string): Row => ({ name, lat: 0, lng: 0, region: "", bearers: 0 })
  const known = new Set(rows.map((r) => r.name))
  const invented = invent(stored.map((r) => r.name), known)
  await report("invented names", invented.map(nameless))
  const json = (path: string) => readFileSync(`${data}/${path}`, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
  const fakes = json("bench/dev.jsonl").filter((row) => row.kind === "fake")
  await report("the benchmark's fakes (dev)", fakes.map((row) => nameless(fold(row.query))))

  // In a benchmark file the second number should be next to nothing: whatever it is for these names, it is for the held-out ones too.
  const towns = new Map(json("train/places.jsonl").map((p) => [p.id, p]))
  await report("other names of cities500 places (train)", some(json("train/aliases.jsonl"), 200_000).map(({ id, text }) => ({ ...nameless(fold(text)), lat: towns.get(id).lat, lng: towns.get(id).lng })))

  const speed = (names: string[]) => {
    const each = names.map((name) => {
      const from = performance.now()
      villages.find(name)
      return performance.now() - from
    }).sort((a, b) => a - b)
    return `${(1000 * each[each.length >> 1]).toFixed(1)} us at the median, ${(1000 * each[Math.floor(each.length * 0.95)]).toFixed(1)} at the 95th percentile`
  }
  const hits = some(stored, 5_000).map((r) => r.name)
  speed(hits)
  console.log(`  a stored name takes ${speed(hits)}`)
  console.log(`  an unknown one takes ${speed(invented.slice(0, 5_000))}`)
}
