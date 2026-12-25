// node extras/postcodes/build/build.ts <name> <reach km> <miss bits> [start bits] [exact|runs]   ->   extras/postcodes/dist/<name>.bin.br
//
//   reach   no code's point may be further than this from its run's, unless that saves more than `miss` bits
//   exact   stores which codes exist. `runs` stores only where each run of codes begins
import { mkdirSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { decode, openIndex } from "../src/data.ts"
import { WIDTH } from "../src/written.ts"
import { countries, kilometres, loadEntries, type Entry, type Point } from "./codes.ts"
import { cover, gridFor, pointOf, type Run } from "./runs.ts"

const [name, reachText, missText, startText, mode = "exact"] = process.argv.slice(2)
const [reach, miss, start, slope] = [+reachText, +missText, +(startText ?? 24), +(process.env.SLOPE ?? 0.2)]
/** Characters kept, where every address or street has a code of its own, or where the end of the code never varies. */
const CUT: Record<string, number> = { JP: 5, PT: 4, SG: 2, FK: 4, GI: 4, GS: 4, IO: 4, PN: 4, TC: 4, NR: 4, ...JSON.parse(process.env.CUT ?? "{}") }
if (process.env.DIGITS) {
  // At most this many digits for codes of five and of six, and three for Japan's and Portugal's.
  const [five, six] = process.env.DIGITS.split(",").map(Number)
  for (const [country, width] of WIDTH) if (width === 5) CUT[country] = five; else if (width === 6) CUT[country] = Math.min(six, CUT[country] ?? 6)
  Object.assign(CUT, { JP: 3, PT: 3, CL: 3, BR: 4 })
}
const population = new Map(countries.map((c) => [c.code, c.population]))
const varints = (list: number[]) => { const out: number[] = []; for (let n of list) { for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); out.push(n) } return Uint8Array.from(out) }
const zigzag = (n: number) => (n < 0 ? -2 * n - 1 : 2 * n)
export const compress = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } })

/** The number in from..to with the most zeros at its end. */
function roundest(from: number, to: number) {
  for (let ten = 1e9; ten >= 1; ten /= 10) { const n = Math.ceil(from / ten) * ten; if (n <= to) return n }
  return to
}
/** Points as steps from the run before. A run that goes back to the point of the run before last writes 0, 0, which no other run can. */
function moves(runs: Run[]) {
  const rows: number[] = [], columns: number[] = []
  runs.forEach((run, i) => {
    const last = runs[i - 1] ?? { row: 0, column: 0 }, older = runs[i - 2]
    const back = older && older.row === run.row && older.column === run.column
    rows.push(back ? 0 : zigzag(run.row - last.row))
    columns.push(back ? 0 : zigzag(run.column - last.column))
  })
  return [varints(rows), varints(columns)]
}
/** Neighbouring runs with one point, which the search can leave behind when a miss sits between them. */
const merged = (runs: Run[]) => runs.reduce<Run[]>((out, run) => {
  const last = out.at(-1)
  if (last && last.row === run.row && last.column === run.column) last.count += run.count
  else out.push({ ...run })
  return out
}, [])

const all = [...loadEntries(CUT)].filter(([country]) => country !== "AE").sort(([a], [b]) => (a < b ? -1 : 1))
const streams: Uint8Array[][] = [[], [], [], []]
const heads: number[][] = []
for (const [country, entries] of all) {
  const grid = gridFor(entries, reach / 3)
  const runs = merged(cover(entries, grid, reach, miss, start, slope))
  const firsts: number[] = []
  let i = 0
  for (const run of runs) { firsts.push(i); i += run.count }
  const starts = firsts.map((f) => (f && !CUT[country] ? roundest(entries[f - 1].number + 1, entries[f].number) : entries[f].number))
  const gaps = (list: number[]) => varints(list.map((n, k) => n - (k ? list[k - 1] + 1 : 0)))
  const own = [mode === "exact" ? gaps(entries.map((e) => e.number)) : gaps(starts), mode === "exact" ? varints(runs.map((r) => r.count - 1)) : new Uint8Array(), ...moves(runs)]
  own.forEach((bytes, k) => streams[k].push(bytes))
  const kept = entries.reduce((most, e) => Math.max(most, e.key.length), 0)
  heads.push([country.charCodeAt(0), country.charCodeAt(1), kept, +(mode === "exact"), Math.round(grid.step * 1000), Math.round(grid.across * 1000), population.get(country) ?? 0, mode === "exact" ? entries.length : runs.length, runs.length, entries.at(-1)!.number, ...own.map((b) => b.length)])
}
const head = Uint32Array.from([heads.length, heads[0].length, ...heads.flat()])
const file = Buffer.concat([new Uint8Array(head.buffer), ...streams.flat()])
const dist = new URL("../dist/", import.meta.url)
mkdirSync(dist, { recursive: true })
const packed = compress(file)
writeFileSync(new URL(`${name}.bin`, dist), file)
writeFileSync(new URL(`${name}.bin.br`, dist), packed)

// Read it back through the shipping reader, and count what it gets right.
const index = openIndex(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer)
const full = loadEntries()
const tally = [...full].map(([country, entries]) => {
  let near = 0, found = 0, total = 0
  const errors: number[] = []
  let close = 0
  for (const e of entries) {
    const hit = country === "AE" ? decode.dubai(e.key) : index.look(country, e.key)
    total++
    if (!hit) continue
    if (hit.exact) found++
    const d = Math.min(...e.points.map((p) => kilometres(p, hit.at)))
    errors.push(kilometres(e.middle, hit.at))
    if (Math.abs(hit.at[0]) > 85 && process.env.TABLE) console.log("odd point", country, e.key, e.points[0], hit.at)
    if (d <= 25) near++
    // An address lies some way from its code's middle, so this is nearer to what a street address meets.
    if (kilometres(e.middle, hit.at) <= 15) close++
  }
  errors.sort((a, b) => a - b)
  return { country, total, near: near / total, close: close / total, found: found / total, error: errors[errors.length >> 1], bytes: country === "AE" ? 0 : heads[all.findIndex(([c]) => c === country)].slice(-4).reduce((a, b) => a + b) }
})
const mean = (weight: (t: (typeof tally)[number]) => number, of: (t: (typeof tally)[number]) => number = (t) => t.near) => ((100 * tally.reduce((s, t) => s + weight(t) * of(t), 0)) / tally.reduce((s, t) => s + weight(t), 0)).toFixed(2)
const people = (t: { country: string }) => population.get(t.country) ?? 0
console.log(`${name.padEnd(12)} reach ${reach} miss ${miss} start ${start} ${mode} | ${packed.length} bytes (${file.length} open) = ${streams.map((s) => compress(Buffer.concat(s)).length).join(" + ")} | ${heads.reduce((s, h) => s + h[8], 0)} runs | within 25 km: codes ${mean((t) => t.total)} countries ${mean(() => 1)} people ${mean(people)} | within 15 km of the middle: codes ${mean((t) => t.total, (t) => t.close)} people ${mean(people, (t) => t.close)} | known: codes ${mean((t) => t.total, (t) => t.found)}`)
if (process.env.TABLE) for (const t of tally.sort((a, b) => a.near - b.near).slice(0, 30)) console.log(`  ${t.country} ${t.total} codes, near ${(100 * t.near).toFixed(1)}, median error ${t.error?.toFixed(1)} km, ${t.bytes} bytes open`)
