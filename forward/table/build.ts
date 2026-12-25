// node forward/table/build.ts <1mb|2mb|5mb|10mb>   ->   forward/table/<size>/dist. Learns from data/train alone.
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { brotliCompressSync } from "node:zlib"
import { isHeldOut } from "./lab/holdout.ts"
import { fromCell, packSize, toCell } from "./src/grid.ts"
import { difference, fold, isForeign, romanise } from "./src/text.ts"

const SIZES = {
  "1mb": { places: 180400, bits: 11, step: 1, aliases: 20000, rules: 8000 },
  "2mb": { places: Infinity, bits: 12, step: 2, aliases: 173000, spread: 60000, rules: Infinity },
  "5mb": { places: Infinity, bits: 14, step: 8, aliases: Infinity, rules: Infinity },
  // For tuning only: like 5mb, without the aliases that lab/samples.ts asks about.
  hold: { places: Infinity, bits: 14, step: 8, aliases: Infinity, rules: Infinity },
  "10mb": { places: Infinity, bits: 15, step: 8, aliases: Infinity, rules: Infinity },
}
const size = process.argv[2] as keyof typeof SIZES
if (!SIZES[size]) throw Error("usage: node forward/table/build.ts <1mb|2mb|5mb|10mb>")
const config = { spread: 20000, village: 3000, ...SIZES[size], ...JSON.parse(process.argv[3] ?? "{}") }
const { bits, step } = config

type Place = { id: number; name: string; ascii: string; lat: number; lng: number; country: string; region: string; regionName: string; population: number }
const at = (path: string) => new URL(path, import.meta.url)
const read = <T>(file: string): T[] => readFileSync(at(`../../data/train/${file}`), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const json = (path: string) => JSON.parse(readFileSync(at(path), "utf8"))
const code = (p: Place) => `${p.country}.${p.region}`
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Biggest first, unless a name takes many more bytes than others. One that another place already has costs little. */
function worthwhile(places: Place[]) {
  const seen = new Set<string>()
  return places
    .map((p) => {
      const bytes = 1.2 + (seen.has(p.name) ? Math.min(2.5, 0.4 * p.name.length) : 0.4 * Buffer.byteLength(p.name))
      seen.add(p.name)
      return [(p.population + config.village) / bytes, p] as const
    })
    .sort(([a], [b]) => b - a)
    .map(([, p]) => p)
}

const places = worthwhile(read<Place>("places.jsonl").sort((a, b) => b.population - a.population || a.id - b.id))
  .slice(0, config.places)
  .map((p) => ({ ...p, cell: toCell(p.lat, p.lng, bits) }))
  .sort((a, b) => order(code(a), code(b)) || a.cell - b.cell || order(a.name, b.name))
for (const p of places) {
  const [lat, lng] = fromCell(p.cell, bits)
  if (Math.abs(lat - p.lat) > 180 / 2 ** bits || Math.abs(lng - p.lng) > 360 / 2 ** bits) throw Error(`cell round trip failed for ${p.name}`)
}

const gaps: number[] = []
const regions = new Map<string, { name: string; size: number }>()
places.forEach((p, i) => {
  const previous = places[i - 1]
  let gap = previous && code(previous) === code(p) ? p.cell - previous.cell : p.cell
  for (; gap > 127; gap = Math.floor(gap / 128)) gaps.push((gap % 128) | 128)
  gaps.push(gap)
  const region = regions.get(code(p))
  if (region) region.size++
  else regions.set(code(p), { name: p.regionName, size: 1 })
})

const chinese: Record<string, string> = json("lab/cn.json")
const readHan = (han: string) => chinese[han] ?? ""

/** How often the package doesn't find a place by an alias it hasn't been given, measured by lab/found.ts. */
function chanceMissed(key: string, name: string, foreign: boolean) {
  const apart = difference(key, name) / Math.max(key.length, name.length)
  return foreign ? Math.min(0.9, 0.03 + apart) : Math.min(0.97, 0.1 + 1.35 * apart)
}

/** Romanised aliases by place, without those that spell the name again. The most useful come first when there's no room for all. */
function aliasLines() {
  const indexOf = new Map(places.map((p, i) => [p.id, i]))
  const seen = places.map((p) => new Set([fold(p.name), fold(p.name, true), fold(p.ascii)].flatMap((key) => [key, key.replaceAll(" ", "")])))
  const all: { i: number; key: string; value: number; foreign: boolean }[] = []
  const aliases = read<{ id: number; text: string }>("aliases.jsonl").filter((a) => size !== "hold" || !isHeldOut(a.text))
  // A spelling that also exists in Latin letters counts as Latin, so those go first.
  for (const { id, text } of [...aliases.filter((a) => !isForeign(a.text)), ...aliases.filter((a) => isForeign(a.text))]) {
    const i = indexOf.get(id)
    if (i === undefined) continue
    const key = romanise(text, readHan)
    if (!key || seen[i].has(key)) continue
    seen[i].add(key)
    const foreign = isForeign(text)
    all.push({ i, key, foreign, value: ((places[i].population + config.spread) * chanceMissed(key, fold(places[i].ascii), foreign)) / (key.length + 2) })
  }
  const lines = places.map(() => ({ latin: [] as string[], foreign: [] as string[] }))
  for (const { i, key, foreign } of all.sort((a, b) => b.value - a.value).slice(0, config.aliases)) lines[i][foreign ? "foreign" : "latin"].push(key)
  console.log(`${Math.min(all.length, config.aliases)} of ${all.length} aliases`)
  // A gap in the list separates aliases in Latin letters from those that were romanised.
  return lines.map(({ latin, foreign }) => [...latin.sort(), ...(foreign.length ? ["", ...foreign.sort()] : [])].join("\t") + "\n").join("")
}

type Rule = [channel: number, query: string, name: string, cost: number]
/** The rules that save the most over what the smaller ones would charge, weighted by how often their letters turn up in names. */
function bestRules(rules: Rule[], count: number) {
  if (count >= rules.length) return rules
  const costs = new Map(rules.map(([c, query, name, cost]) => [`${c}|${query}|${name}`, cost]))
  const costOf = (c: number, query: string, name: string) => (query || name ? (costs.get(`${c}|${query}|${name}`) ?? 11 * (query.length + name.length)) : 0)
  const chunks = new Map<string, number>([["", 0]])
  let letters = 0
  for (const { ascii } of places) {
    const name = fold(ascii).replace(/[^a-z ]/g, "")
    for (let i = 0; i < name.length; i++, letters++) for (const chunk of new Set([name[i], name.slice(i, i + 2)])) chunks.set(chunk, (chunks.get(chunk) ?? 0) + 1)
  }
  chunks.set("", letters)
  const value = ([c, query, name, cost]: Rule) => {
    let instead = 11 * (query.length + name.length)
    for (let i = 0; i <= query.length; i++)
      for (let j = 0; j <= name.length; j++) {
        if (i + j === 0 || i + j === query.length + name.length) continue
        instead = Math.min(instead, costOf(c, query.slice(0, i), name.slice(0, j)) + costOf(c, query.slice(i), name.slice(j)))
      }
    return (chunks.get(name) ?? 0) * 2 ** -cost * Math.max(0, instead - cost)
  }
  return rules.map((rule) => [value(rule), rule] as const).sort(([a], [b]) => b - a).slice(0, count).map(([, rule]) => rule)
}

/** Learned chunk costs as "channel query name cost", grouped so that neighbours look alike. */
function channelLines() {
  const rules = bestRules(json("lab/r-K1-A2.json").rules, config.rules)
  // The trainer numbers its channels 14 for Japanese readings of Han and 15 for Latin.
  const channel = (c: number) => (c === 15 ? 0 : c === 14 ? 13 : c)
  const byChannel = Map.groupBy(rules, ([c]) => channel(c))
  return [...byChannel].map(([c, list]) => {
    const byQuery = Map.groupBy(list.sort((a, b) => order(a[1], b[1]) || order(a[2], b[2])), ([, query]) => query)
    return `${c}\n` + [...byQuery].map(([query, rules]) => [query, ...rules.map(([, , name, cost]) => name + String.fromCharCode(48 + Math.min(60, Math.round(cost * 4))))].join("\t")).join("\n")
  }).join("\n\n")
}
const readings = (table: Record<string, string>) => [...Map.groupBy(Object.keys(table), (han) => table[han])].sort(([a], [b]) => order(a, b)).map(([sound, han]) => `${sound} ${han.join("")}`).join("\n")

const dist = at(`${size}/dist/`)
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
const write = (name: string, bytes: string | Uint8Array) => writeFileSync(new URL(name, dist), bytes)
const regionLines = Buffer.from([...regions].map(([k, { name, size }]) => [...k.split("."), name, size].join("\t")).join("\n"))
const header = new Uint8Array(Uint32Array.of(places.length, bits, step, regionLines.length, gaps.length).buffer)
write("names.txt", places.map((p) => p.name).join("\n"))
write("places.bin", Buffer.concat([header, regionLines, Uint8Array.from(gaps), Uint8Array.from(places, (p) => packSize(p.population, step))]))
write("aliases.txt", config.aliases ? aliasLines() : "")
write("sounds.txt", [channelLines(), readings(chinese), readings(json("lab/jp.json"))].join("\n\n\n"))

const scratch = mkdtempSync(join(tmpdir(), "geocodelm-"))
const objects = ["lanes", "scan", "search"].map((name) => {
  const object = join(scratch, `${name}.o`)
  execFileSync("clang", ["--target=wasm32", "-msimd128", "-O3", "-ffreestanding", "-fno-builtin", "-nostdlib", "-c", at(`src/${name}.c`).pathname, "-o", object])
  return object
})
const symbols = ["lanes", "firsts", "filled", "one", "two", "insert", "rest", "begin", "places", "totals", "found", "keep", "limit", "__heap_base"]
execFileSync("wasm-ld", ["--no-entry", "--strip-all", ...symbols.map((s) => `--export=${s}`), ...objects, "-o", new URL("kernel.wasm", dist).pathname])
execFileSync("bun", ["build", at(process.env.QUICK ? "lab/entry.ts" : "src/index.ts").pathname, "--target=browser", "--external=node:fs/promises", ...(process.env.QUICK ? [] : ["--minify"]), `--outfile=${new URL("index.js", dist).pathname}`])

let total = 0
if (!process.env.QUICK) for (const name of ["names.txt", "places.bin", "aliases.txt", "sounds.txt", "kernel.wasm", "index.js"]) {
  const bytes = readFileSync(new URL(name, dist))
  const packed = bytes.length ? Math.min(bytes.length, brotliCompressSync(bytes).length) : 0
  total += packed
  console.log(`${name.padEnd(12)} ${(packed / 1000).toFixed(1).padStart(8)} KB`)
}
rmSync(scratch, { recursive: true })
console.log(`${size}          ${(total / 1000).toFixed(1).padStart(8)} KB`)
