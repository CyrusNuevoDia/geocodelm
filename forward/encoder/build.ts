// node build.ts <weights> <out folder> [judge.json] [sound=14 check=6 named=5000] [fit]   ->   <out folder>/dist
//
// With only weights the model answers alone. A judge adds the spelling evidence, and "sound" adds a memory of other names,
// at that many hash bits each. "fit" leaves the validation names out of it, for train/collect.ts.
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { BITS, heldOut, loadTrain } from "./places.ts"
import { packMemory } from "./src/memory.ts"
import { fold } from "./src/text.ts"

const [weights, out, ...rest] = process.argv.slice(2)
const judge = rest.find((r) => r.endsWith(".json"))
const option = (name: string, otherwise: number) => +(rest.find((r) => r.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise)
const [sound, check, named] = [option("sound", 0), option("check", 6), option("named", 5000)]
if (!weights || !out) {
  console.error("usage: node build.ts <weights> <out folder> [judge.json] [sound=14 check=6 named=5000] [fit]")
  process.exit(2)
}
const dist = pathToFileURL(resolve(out, "dist") + "/")
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

const { places, aliases } = loadTrain()
const gaps: number[] = []
const regions = new Map<string, { name: string; size: number }>()
places.forEach((p, i) => {
  const previous = places[i - 1]
  let gap = previous?.code === p.code ? p.cell - previous.cell : p.cell
  for (; gap > 127; gap = Math.floor(gap / 128)) gaps.push((gap % 128) | 128)
  gaps.push(gap)
  const region = regions.get(p.code)
  if (region) region.size++
  else regions.set(p.code, { name: p.regionName, size: 1 })
})
const sections = [
  Buffer.from(places.map((p) => p.name).join("\n")),
  Buffer.from([...regions].map(([code, { name, size }]) => [...code.split("."), name, size].join("\t")).join("\n")),
  Uint8Array.from(gaps),
]
// Populations count eighths of a doubling, two at a time, and must still round to the same whole doubling, which is what the model learned.
const populations = Uint8Array.from(places, (p) => {
  const doublings = Math.log2(p.population + 1)
  return Math.min(2 * Math.round(4 * doublings), 8 * Math.round(doublings) + 2)
})
const header = new Uint8Array(Uint32Array.of(places.length, BITS, ...sections.map((s) => s.length)).buffer)
writeFileSync(new URL("places.bin", dist), Buffer.concat([header, ...sections, populations]))
copyFileSync(weights, new URL("weights.bin", dist))
copyFileSync(new URL("src/engine.wasm", import.meta.url), new URL("engine.wasm", dist))
const files = ["places.bin", "weights.bin", "engine.wasm"]
if (judge) {
  copyFileSync(judge, new URL("judge.json", dist))
  files.push("judge.json")
}
if (sound) {
  // The most populous place with a string owns it, as in the benchmark.
  const owner = new Map<string, number>()
  const claim = (s: string, i: number) => { if (!owner.has(s) || places[owner.get(s)!].population < places[i].population) owner.set(s, i) }
  places.forEach((p, i) => { claim(fold(p.name), i); claim(fold(p.ascii), i) })
  for (const { text, place } of aliases) claim(fold(text), place)
  const others = aliases.filter(({ text, place }) => fold(text) !== fold(places[place].name) && owner.get(fold(text)) === place && !(rest.includes("fit") && heldOut(fold(text))))
  // Towns' own names go in by sound alone, since the model reads their spelling anyway.
  const names = places.flatMap((p, place) => (p.population >= named ? [{ text: p.name, place, heardOnly: true }] : []))
  writeFileSync(new URL("memory.bin", dist), packMemory([...others, ...names], places.length, sound, check))
  files.push("memory.bin")
}
execFileSync("bun", ["build", new URL("src/index.ts", import.meta.url).pathname, "--target=node", "--minify", `--define=FILES=${JSON.stringify(files)}`, `--outfile=${new URL("index.js", dist).pathname}`], { stdio: "inherit" })
