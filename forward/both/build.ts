// node build.ts <weights.bin> <out folder> [option=value...] [fit]   ->   <out folder>/dist
//
//   judge=<file>     the judge to ship. Without one the package can only be used by train/collect.ts
//   train=<folder>   names to store, data/train unless given
//   sure=<file>      how sure the encoder is of each alias (train/doubt.py). The table stores the ones it gets wrong first
//   budget=<KB>      fill the package up to this size with spellings for the table
//   aliases=<count>  or store this many. All of them unless given
//   memory=<count>   have the hashed memory store only what the table leaves out, and at most this many. Everything unless given
//   sound=14 check=6 named=5000    bits for each name's sound and its spelling, and the population from which a place's own name goes in
//   villages=<file>  a store of more places, from ../places/build.ts, which src/elsewhere.ts asks
//   places=<count> bits=14 step=8  how many places, how finely their coordinates are cut, and steps to each doubling of population
//
// "fit" leaves the validation names out of both parts, for train/collect.ts: the encoder has never seen those, so the judge learns
// from searches that nothing in the package has stored.
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { brotliCompressSync } from "node:zlib"
import { heldOut, type Place } from "../encoder/places.ts"
import { packMemory } from "../encoder/src/memory.ts"
import { fold } from "../encoder/src/text.ts"
import { difference, fold as foldName, isForeign, romanise } from "../table/src/text.ts"
import { loadPlaces } from "./places.ts"

const [weights, out, ...rest] = process.argv.slice(2)
if (!weights || !out) {
  console.error("usage: node build.ts <weights.bin> <out folder> [option=value...] [fit]")
  process.exit(2)
}
const text = (name: string) => rest.findLast((r) => r.startsWith(`${name}=`))?.slice(name.length + 1)
const option = (name: string, otherwise: number) => +(text(name) ?? otherwise)
const dist = pathToFileURL(resolve(out, "dist") + "/")
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

const [bits, step] = [option("bits", 14), option("step", 8)]
const { places, aliases: all, sure } = loadPlaces({ folder: text("train"), bits, most: option("places", Infinity), sureFile: text("sure") })
const ranked = all.map((a, i) => ({ ...a, value: worth(places[a.place], a.text, sure?.[i]) }))
const aliases = rest.includes("fit") ? ranked.filter((a) => !heldOut(fold(a.text))) : ranked

function packPlaces() {
  const gaps: number[] = []
  const regions = new Map<string, { name: string; size: number }>()
  places.forEach((p, i) => {
    let gap = places[i - 1]?.code === p.code ? p.cell - places[i - 1].cell : p.cell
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
  // Populations travel in eighths of a doubling, and must still round to the same whole doubling, which is what the model learned.
  const populations = Uint8Array.from(places, (p) => {
    const doublings = Math.log2(p.population + 1)
    return Math.max(8 * Math.round(doublings) - 4, Math.min((8 / step) * Math.round(step * doublings), 8 * Math.round(doublings) + 3))
  })
  const header = new Uint8Array(Uint32Array.of(places.length, bits, ...sections.map((s) => s.length)).buffer)
  return Buffer.concat([header, ...sections, populations])
}

const chinese: Record<string, string> = JSON.parse(readFileSync(new URL("../table/lab/cn.json", import.meta.url), "utf8"))
const readHan = (han: string) => chinese[han] ?? ""
/** What the table could store, the most useful first. */
const spellings = (() => {
  const seen = places.map((p) => new Set([foldName(p.name), foldName(p.name, true), foldName(p.ascii)].flatMap((key) => [key, key.replaceAll(" ", "")])))
  const kept: { place: number; key: string; value: number; foreign: boolean }[] = []
  // A spelling that also exists in Latin letters counts as Latin, so those go first.
  for (const { place, text, value } of [...aliases.filter((a) => !isForeign(a.text)), ...aliases.filter((a) => isForeign(a.text))]) {
    const key = romanise(text, readHan)
    if (!key || seen[place].has(key)) continue
    seen[place].add(key)
    kept.push({ place, key, foreign: isForeign(text), value })
  }
  return kept.sort((a, b) => b.value - a.value)
})()
/** The table's file for the best `most` spellings: a line per place, those in Latin letters first and then, after a gap, those from other scripts. */
function aliasLines(most: number) {
  const lines = places.map(() => ({ latin: [] as string[], foreign: [] as string[] }))
  for (const { place, key, foreign } of spellings.slice(0, most)) lines[place][foreign ? "foreign" : "latin"].push(key)
  return lines.map(({ latin, foreign }) => [...latin.sort(), ...(foreign.length ? ["", ...foreign.sort()] : [])].join("\t") + "\n").join("")
}
/** How much storing a spelling helps for each letter it takes: more for bigger places, and for spellings that the encoder gets wrong or nearly so. */
function worth(p: Place, text: string, sure: number | undefined) {
  const key = foldName(text)
  const missed = sure === undefined ? difference(key, foldName(p.ascii)) / Math.max(key.length, p.ascii.length) : 1 / (1 + Math.exp((sure - 3) / 2))
  return ((p.population + 20000) * missed) / (key.length + 2)
}

/** Other names as hashes of their sound, those that the table stores last. The most populous place with a string owns it, as in the benchmark. */
function memory(stored: number) {
  const owner = new Map<string, number>()
  const claim = (s: string, i: number) => { if (!owner.has(s) || places[owner.get(s)!].population < places[i].population) owner.set(s, i) }
  places.forEach((p, i) => { claim(fold(p.name), i); claim(fold(p.ascii), i) })
  for (const { text, place } of all) claim(fold(text), place)
  let others = aliases.filter(({ text, place }) => fold(text) !== fold(places[place].name) && owner.get(fold(text)) === place)
  // When bytes are short, only what the table doesn't store. A name costs the same here whatever its length.
  const most = option("memory", Infinity)
  const dropped = new Set(spellings.slice(stored).map(({ place, key }) => `${place} ${key}`))
  const value = (a: (typeof others)[number]) => a.value * (foldName(a.text).length + 2)
  if (most < Infinity) others = others.filter((a) => dropped.has(`${a.place} ${romanise(a.text, readHan)}`)).sort((a, b) => value(b) - value(a)).slice(0, most)
  console.log(`${others.length} names in the memory, and ${stored} of ${spellings.length} spellings in the table`)
  // Towns' own names go in by sound alone, since the model reads their spelling anyway.
  const names = places.flatMap((p, place) => (p.population >= option("named", 5000) ? [{ text: p.name, place, heardOnly: true }] : []))
  return packMemory([...others, ...names], places.length, option("sound", 14), option("check", 6))
}

const table = new URL("../table/5mb/dist/", import.meta.url)
writeFileSync(new URL("places.bin", dist), packPlaces())
copyFileSync(weights, new URL("weights.bin", dist))
copyFileSync(new URL("../encoder/src/engine.wasm", import.meta.url), new URL("engine.wasm", dist))
copyFileSync(new URL("src/nibbles.wasm", import.meta.url), new URL("nibbles.wasm", dist))
copyFileSync(new URL("kernel.wasm", table), new URL("kernel.wasm", dist))
// The rest of sounds.txt is for the scan by sound, which adapt.ts leaves out.
writeFileSync(new URL("chinese.txt", dist), readFileSync(new URL("sounds.txt", table), "utf8").split("\n\n\n")[1])
if (text("villages")) copyFileSync(text("villages")!, new URL("villages.bin", dist))
if (text("judge")) copyFileSync(text("judge")!, new URL("judge.json", dist))

const compressed = (bytes: Uint8Array) => Math.min(bytes.length, brotliCompressSync(bytes).length)
/** index.js and judge.json, which come later, and the reader that a village store needs. */
const LATER = 43_000 + (text("villages") ? 3000 : 0)
let stored = Math.min(spellings.length, option("aliases", Infinity))
let remembered = memory(stored)
let lines = aliasLines(stored)
if (text("budget")) {
  const room = option("budget", 0) * 1000 - LATER - readdirSync(dist).reduce((sum, name) => sum + compressed(readFileSync(new URL(name, dist))), 0)
  if (room < compressed(remembered)) throw Error(`the weights take ${Math.round(compressed(readFileSync(weights)) / 1000)} KB, which leaves ${Math.round(room / 1000)} for names. Smaller weights fit, or fewer places=`)
  // The later spellings are longer, so the cost of each has to be corrected a few times to get within a few KB.
  for (let round = 0; round < 4; round++) {
    const [taken, left] = [compressed(Buffer.from(lines)), room - compressed(remembered)]
    if (taken <= left && (stored === spellings.length || taken > left - 4000)) break
    stored = Math.min(spellings.length, Math.floor(((left - 2000) * stored) / taken))
    remembered = memory(stored)
    lines = aliasLines(stored)
  }
}
writeFileSync(new URL("aliases.txt", dist), lines)
writeFileSync(new URL("memory.bin", dist), remembered)
execFileSync(new URL("bundle.sh", import.meta.url).pathname, [resolve(out)], { stdio: "inherit" })
