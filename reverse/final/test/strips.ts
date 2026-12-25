// node reverse/final/test/strips.ts <package folder> [--list] [workers=<n>]
//
// Asks label() for the whole map, every 0.005 degrees north and 0.01 east (1.3 billion points), and looks for wrong strips
// (see reverse/table/WRONG-STRIPS.md): one label that starts and ends along two straight parallel lines, up to 0.25 degrees
// apart and at least 0.2 long, lying either way. Real areas can look like that too (Kansas counties), so the outlines
// decide at five points along each one. Exits with 1 if any strip is wrong. Give it 16 cores and 48 GB: about 25 s.
import { spawnSync } from "node:child_process"
import { availableParallelism } from "node:os"
import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import { keys } from "./names.ts"

const [UP, EAST] = [0.005, 0.01]
const [ROWS, COLUMNS] = [Math.round(180 / UP), Math.round(360 / EAST)]
const BAND = 300 // rows a worker does at a time
const LONG = 0.2
const THICK = 0.25
const LEVELS = ["country", "region", "town"] as const
type Level = (typeof LEVELS)[number]
type Strip = { level: Level; lies: "east-west" | "north-south"; south: number; north: number; west: number; east: number; label: number }
type Package = {
  label(lats: Float64Array, lngs: Float64Array): Record<Level, Int32Array>
  reverse(lat: number, lng: number): { city?: string | null; name?: string; region?: string; country?: string } | null
}

const lat = (row: number) => -90 + (row + 0.5) * UP
const lng = (column: number) => -180 + (column + 0.5) * EAST

/** Rectangles of one label. `line` and `along` are the steps in the array across and along the strip. */
function find(labels: Int32Array, lines: number, length: number, line: number, along: number, first: number, last: number, long: number, thick: number) {
  const found: { from: number; deep: number; start: number; end: number; label: number }[] = []
  for (let l = Math.max(1, first); l < last; l++) {
    for (let start = 0; start < length; ) {
      const here = l * line + start * along
      const label = labels[here]
      if (label === labels[here - line]) { start++; continue }
      let end = start + 1
      while (end < length && labels[l * line + end * along] === label && labels[(l - 1) * line + end * along] !== label) end++
      if (end - start >= long) {
        const share = (other: number) => {
          let same = 0
          for (let k = start; k < end; k++) if (labels[other * line + k * along] === label) same++
          return same / (end - start)
        }
        let deep = 1
        while (deep <= thick && l + deep < lines && share(l + deep) >= 0.9) deep++
        if (deep <= thick && l + deep < lines && share(l + deep) <= 0.1) found.push({ from: l, deep, start, end, label })
      }
      start = end
    }
  }
  return found
}

if (!isMainThread) {
  const map: Package = await (await import(workerData)).open()
  parentPort!.on("message", (first: number) => {
    // One row before, and enough after to see a strip end.
    const [from, to] = [Math.max(0, first - 1), Math.min(ROWS, first + BAND + Math.ceil(THICK / UP) + 2)]
    const rows = to - from
    const labels = Object.fromEntries(LEVELS.map((level) => [level, new Int32Array(rows * COLUMNS)])) as Record<Level, Int32Array>
    const lngs = Float64Array.from({ length: COLUMNS }, (_, x) => lng(x))
    for (let y = 0; y < rows; y++) {
      const answer = map.label(new Float64Array(COLUMNS).fill(lat(from + y)), lngs)
      for (const level of LEVELS) labels[level].set(answer[level], y * COLUMNS)
    }
    const strips: Strip[] = []
    const own = Math.min(BAND, ROWS - first)
    for (const level of LEVELS) {
      for (const s of find(labels[level], rows, COLUMNS, COLUMNS, 1, first - from, first - from + own, LONG / EAST, Math.round(THICK / UP)))
        strips.push({ level, lies: "east-west", south: lat(from + s.from) - UP / 2, north: lat(from + s.from + s.deep) - UP / 2, west: lng(s.start) - EAST / 2, east: lng(s.end) - EAST / 2, label: s.label })
      const inner = labels[level].subarray((first - from) * COLUMNS, (first - from + own) * COLUMNS)
      for (const s of find(inner, COLUMNS, own, 1, COLUMNS, 1, COLUMNS, LONG / UP, Math.round(THICK / EAST)))
        strips.push({ level, lies: "north-south", south: lat(first + s.start) - UP / 2, north: lat(first + s.end) - UP / 2, west: lng(s.from) - EAST / 2, east: lng(s.from + s.deep) - EAST / 2, label: s.label })
    }
    parentPort!.postMessage(strips)
  })
} else {
  const args = process.argv.slice(2)
  const dir = args.find((a) => !a.startsWith("--") && !a.startsWith("workers="))
  if (!dir) {
    console.error("usage: node reverse/final/test/strips.ts <package folder> [--list] [workers=<n>]")
    process.exit(2)
  }
  const began = performance.now()
  const module = pathToFileURL(resolve(realpathSync(resolve(dir, "dist")), "index.js")).href
  const bands = Array.from({ length: Math.ceil(ROWS / BAND) }, (_, i) => i * BAND)
  const strips: Strip[] = []
  const count = +(args.find((a) => a.startsWith("workers="))?.split("=")[1] ?? Math.min(16, availableParallelism()))
  await Promise.all(
    Array.from({ length: count }, () => {
      const worker = new Worker(new URL(import.meta.url), { workerData: module })
      return new Promise<void>((done, failed) => {
        const next = () => (bands.length ? worker.postMessage(bands.shift()) : worker.terminate().then(() => done()))
        worker.on("message", (found: Strip[]) => { strips.push(...found); next() }).on("error", failed)
        next()
      })
    }),
  )
  const scanned = performance.now()

  const map: Package = await (await import(module)).open()
  const spots = strips.flatMap((s) => [0.1, 0.3, 0.5, 0.7, 0.9].map((part) => (s.lies === "east-west" ? [(s.south + s.north) / 2, s.west + part * (s.east - s.west)] : [s.south + part * (s.north - s.south), (s.west + s.east) / 2])))
  const asked = spawnSync("python3", [resolve(import.meta.dirname, "outlines.py")], { input: JSON.stringify(spots), maxBuffer: 2 ** 30, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] })
  if (asked.status !== 0) throw Error("outlines.py failed, see above")
  const truths: { country: string[]; region: string[]; town: string[]; kind: string }[] = JSON.parse(asked.stdout)
  const among = (answer: string | null | undefined, names: string[]) => !!answer && names.some((n) => keys(n).some((k) => keys(answer).includes(k)))
  // undefined where the outlines can't say.
  const right = (level: Level, [lat, lng]: number[], truth: (typeof truths)[number]) => {
    const hit = map.reverse(lat, lng)
    if (level === "country") return hit ? truth.country.includes(hit.country ?? "") : !truth.country.length
    if (!truth.country.length) return hit ? false : undefined
    if (level === "region") return truth.region.length ? among(hit?.region, truth.region) : undefined
    const city = hit && (hit.city === undefined ? hit.name : hit.city)
    if (truth.kind === "unmapped") return undefined
    return truth.town.length ? among(city, truth.town) : !city
  }
  const judged = strips.map((s, i) => {
    const votes = [0, 1, 2, 3, 4].map((k) => right(s.level, spots[i * 5 + k], truths[i * 5 + k])).filter((v) => v !== undefined)
    const wrong = votes.filter((v) => !v).length
    return { ...s, verdict: votes.length < 3 ? "unclear" : wrong >= 0.8 * votes.length ? "wrong" : wrong <= 0.4 * votes.length ? "real" : "unclear" }
  })
  // On a sphere whose whole surface is 1.
  const share = (s: Strip) => ((Math.sin((s.north * Math.PI) / 180) - Math.sin((s.south * Math.PI) / 180)) / 2) * ((s.east - s.west) / 360)
  const bad = judged.filter((s) => s.verdict === "wrong").sort((a, b) => share(b) - share(a))
  console.log(`${dir}: ${((ROWS * COLUMNS) / 1e6).toFixed(0)} million points in ${((scanned - began) / 1000).toFixed(0)} s with ${count} workers, ${((performance.now() - scanned) / 1000).toFixed(0)} s to judge`)
  console.table(Object.fromEntries(LEVELS.map((level) => {
    const of = judged.filter((s) => s.level === level)
    const thick = bad.filter((s) => s.level === level)
    return [level, { wrong: thick.length, "share of the map": `${(100 * thick.reduce((sum, s) => sum + share(s), 0)).toFixed(5)}%`, "longest, degrees": +Math.max(0, ...thick.map((s) => Math.max(s.east - s.west, s.north - s.south))).toFixed(1), real: of.filter((s) => s.verdict === "real").length, unclear: of.filter((s) => s.verdict === "unclear").length }]
  })))
  const say = (level: Level, [lat, lng]: number[]) => { const hit = map.reverse(lat, lng); return hit ? (level === "country" ? hit.country : level === "region" ? `${hit.region}, ${hit.country}` : `${hit.city ?? "no town"}, ${hit.country}`) : "sea" }
  for (const level of LEVELS)
    for (const s of bad.filter((s) => s.level === level).slice(0, args.includes("--list") ? Infinity : 6)) {
      const middle = strips.findIndex((t) => t.level === s.level && t.lies === s.lies && t.south === s.south && t.west === s.west) * 5 + 2
      const truth = truths[middle]
      console.log(`${level} ${s.lies}, ${s.south.toFixed(2)} to ${s.north.toFixed(2)} north, ${s.west.toFixed(2)} to ${s.east.toFixed(2)} east: says ${say(level, spots[middle])}, is ${truth[level][0] ?? (truth.country.length ? truth.kind : "sea")}`)
    }
  console.log(bad.length ? `FAILED: ${bad.length} wrong strips` : "passed: no wrong strips")
  process.exit(bad.length ? 1 : 0)
}
