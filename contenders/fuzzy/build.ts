// node contenders/fuzzy/build.ts [places] [bits]   ->   contenders/fuzzy/dist
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { fromCell, toCell } from "./src/grid.ts"

type Place = { id: number; name: string; lat: number; lng: number; country: string; region: string; regionName: string; population: number }
const read = <T>(file: string): T[] =>
  readFileSync(new URL(`../../data/train/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

const [limit = Infinity, bits = 14] = process.argv.slice(2).map(Number)
const dist = new URL("dist/", import.meta.url)
const code = (p: Place) => `${p.country}.${p.region}`
const places = read<Place>("places.jsonl")
  .sort((a, b) => b.population - a.population || a.id - b.id)
  .slice(0, limit)
  .map((p) => ({ ...p, cell: toCell(p.lat, p.lng, bits) }))
  .sort((a, b) => (code(a) < code(b) ? -1 : code(a) > code(b) ? 1 : a.cell - b.cell))

for (const p of places.slice(0, 5000)) {
  const [lat, lng] = fromCell(p.cell, bits)
  if (Math.abs(lat - p.lat) > 180 / 2 ** bits || Math.abs(lng - p.lng) > 360 / 2 ** bits) throw Error(`cell round trip failed for ${p.name}`)
}

const gaps: number[] = []
const sizes = new Map<string, { name: string; size: number }>()
places.forEach((p, i) => {
  const previous = places[i - 1]
  let gap = previous && code(previous) === code(p) ? p.cell - previous.cell : p.cell
  for (; gap > 127; gap = Math.floor(gap / 128)) gaps.push((gap % 128) | 128)
  gaps.push(gap)
  const region = sizes.get(code(p))
  if (region) region.size++
  else sizes.set(code(p), { name: p.regionName ?? "", size: 1 })
})

/**
 * The usual Mandarin reading of each Han character, as "syllable characters" lines. Aliases often include both the characters and
 * their spaced-out pinyin, so lining the two up and taking the majority gives the reading.
 */
function readings() {
  const byPlace = Map.groupBy(read<{ id: number; text: string }>("aliases.jsonl"), (alias) => alias.id)
  const votes = new Map<string, Map<string, number>>()
  for (const aliases of byPlace.values()) {
    const spelled = aliases.filter(({ text }) => /^[a-z]+( [a-z]+)+$/.test(text)).map(({ text }) => text.split(" "))
    for (const { text } of aliases) {
      if (!/^\p{Script=Han}{2,}$/u.test(text)) continue
      const characters = [...text]
      for (const syllables of spelled)
        if (syllables.length === characters.length)
          characters.forEach((character, i) => {
            const tally = votes.get(character) ?? new Map<string, number>()
            votes.set(character, tally.set(syllables[i], (tally.get(syllables[i]) ?? 0) + 1))
          })
    }
  }
  const winner = (tally: Map<string, number>) => [...tally].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  const bySyllable = Map.groupBy([...votes.keys()].sort(), (character) => winner(votes.get(character)!))
  return [...bySyllable].sort(([a], [b]) => (a < b ? -1 : 1)).map(([syllable, characters]) => `${syllable} ${characters.join("")}`).join("\n")
}

const sections = [
  Buffer.from(places.map((p) => p.name).join("\n")),
  Buffer.from([...sizes].map(([k, { name, size }]) => [...k.split("."), name, size].join("\t")).join("\n")),
  Buffer.from(readings()),
  Uint8Array.from(gaps),
]
const populations = Uint8Array.from(places, (p) => Math.round(8 * Math.log2(p.population + 1)))
const header = new Uint8Array(Uint32Array.of(places.length, bits, ...sections.map((s) => s.length)).buffer)

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
writeFileSync(new URL("places.bin", dist), Buffer.concat([header, ...sections, populations]))
execFileSync("bun", ["build", new URL("src/index.ts", import.meta.url).pathname, "--target=node", "--minify", `--outfile=${new URL("index.js", dist).pathname}`])
