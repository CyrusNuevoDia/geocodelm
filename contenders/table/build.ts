// node contenders/table/build.ts   ->   contenders/table/dist
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { loadAliases, loadPlaces } from "./build/data.ts"
import { solve } from "./build/solve.ts"
import { doublingOf, encodeRank, huffman } from "./src/code.ts"
import { fold, spellings } from "./src/fold.ts"
import { toCell } from "./src/grid.ts"
import { printsFor } from "./src/index.ts"
import { hashKey } from "./src/ribbon.ts"

const bits = 14
const tableBytes = 1000 * +(process.argv[2] ?? 560)
const dist = new URL("dist/", import.meta.url)
const code = (p: { country: string; region: string }) => `${p.country}.${p.region}`
const ranked = loadPlaces()
const places = ranked
  .map((p) => ({ ...p, cell: toCell(p.lat, p.lng, bits) }))
  .sort((a, b) => (code(a) < code(b) ? -1 : code(a) > code(b) ? 1 : a.cell - b.cell))
const regionNames = new Map(places.map((p) => [code(p), p.regionName]))

const gaps: number[] = []
const sizes = new Map<string, number>()
places.forEach((p, i) => {
  const previous = places[i - 1]
  let gap = previous && code(previous) === code(p) ? p.cell - previous.cell : p.cell
  for (; gap > 127; gap = Math.floor(gap / 128)) gaps.push((gap % 128) | 128)
  gaps.push(gap)
  sizes.set(code(p), (sizes.get(code(p)) ?? 0) + 1)
})
const populations = Uint8Array.from(places, (p) => Math.round(8 * Math.log2(p.population + 1)))

// Every alias goes to its most populous claimant.
const rankOf = new Map(places.map((p, i) => ({ id: p.id, i })).sort((a, b) => populations[b.i] - populations[a.i] || a.i - b.i).map((p, rank) => [p.id, rank]))
const populationOf = new Map(ranked.map((p) => [p.id, p.population]))
const named = new Map<string, number>()
const claims = new Map<string, number>()
for (const p of ranked) {
  for (const s of spellings(p.name)) if (!named.has(s)) named.set(s, p.id)
  if (!claims.has(fold(p.ascii))) claims.set(fold(p.ascii), p.id)
}
for (const { id, text } of loadAliases()) {
  const key = fold(text)
  if (key && (populationOf.get(claims.get(key)!) ?? -1) < populationOf.get(id)!) claims.set(key, id)
}
const isLatin = (s: string) => /^[\p{Script=Latin}\p{N} ]*$/u.test(s)
const wanted = [...claims].filter(([key, id]) => key.length >= 3 && named.get(key) !== id)
const mass = [0, 0]
for (const [key, id] of wanted) mass[+isLatin(key)] += populationOf.get(id)! + 1
const counts = Array(16).fill(1)
for (const [, id] of wanted) counts[doublingOf(rankOf.get(id)!)] += Math.min(1, populationOf.get(id)! / 30000)
const codes = huffman(counts)
const entries = wanted
  .map(([key, id]) => {
    const prints = printsFor(key, named.has(key))
    const bits = [...Array(prints).fill(0), ...[...encodeRank(rankOf.get(id)!, codes)].map(Number)]
    return { key: hashKey(key), bits, value: (populationOf.get(id)! + 1) / mass[+isLatin(key)] / bits.length }
  })
  .sort((a, b) => b.value - a.value)
let room = tableBytes * 8
const chosen = entries.filter((e) => (room -= e.bits.length) > -0.01 * tableBytes * 8)
const { solution, kept } = solve(chosen, tableBytes / 4)
console.log(`${kept.filter(Boolean).length} of ${entries.length} aliases stored, ${chosen.length} tried, codes ${codes}`)

const names = Buffer.from(places.map((p) => p.name).join("\n"))
const regions = Buffer.from([...sizes].map(([k, n]) => [...k.split("."), regionNames.get(k) ?? "", n].join("\t")).join("\n"))
const cells = Uint8Array.from(gaps)
const codeWords = Buffer.from(codes.join(","))
const header = new Uint8Array(Uint32Array.of(places.length, bits, names.length, regions.length, cells.length, codeWords.length).buffer)

mkdirSync(dist, { recursive: true })
writeFileSync(new URL("places.bin", dist), Buffer.concat([header, names, regions, cells, populations, codeWords]))
writeFileSync(new URL("aliases.bin", dist), new Uint8Array(solution.buffer))
execFileSync("bun", ["build", new URL("src/index.ts", import.meta.url).pathname, "--target=node", "--minify", `--outfile=${new URL("index.js", dist).pathname}`])
