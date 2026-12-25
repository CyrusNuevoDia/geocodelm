import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { toCell } from "./src/grid.ts"
import { fold } from "./src/text.ts"

export const BITS = 14
const load = (file: string) =>
  readFileSync(new URL(`../../data/train/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

export type Place = {
  id: number; name: string; ascii: string; lat: number; lng: number
  country: string; region: string; regionName: string; population: number
  code: string; cell: number
}
export type Alias = { place: number; text: string }

/** Places in shipping order: by region, then along the Hilbert curve. Aliases point at that order. */
export function loadTrain() {
  const places: Place[] = load("places.jsonl")
    .map((p) => ({ ...p, code: `${p.country}.${p.region}`, cell: toCell(p.lat, p.lng, BITS) }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.cell - b.cell || b.population - a.population || a.id - b.id))
  const index = new Map(places.map((p, i) => [p.id, i]))
  const aliases: Alias[] = load("aliases.jsonl").map((a) => ({ place: index.get(a.id)!, text: a.text }))
  return { places, aliases }
}

export function random(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

// Letters NFKD leaves whole.
const PLAIN: Record<string, string> = { ø: "o", ł: "l", đ: "d", ð: "d", ı: "i", ß: "ss", æ: "ae", œ: "oe", þ: "th", ħ: "h", ə: "a", ŋ: "ng" }
const DIGRAPHS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", å: "aa", ø: "oe" }
const plain = (s: string) => s.replace(/[øłđðıßæœþħəŋ]/g, (c) => PLAIN[c])

/** ASCII spellings of a name: accents dropped, and German or Nordic vowels written as two letters. */
export function spellings(name: string): string[] {
  const simple = plain(fold(name))
  if (!/[^\x00-\x7f]/.test(name)) return [simple]
  const digraphs = name.normalize("NFC").toLowerCase().replace(/[äöüåø]/g, (c) => DIGRAPHS[c])
  return [...new Set([simple, plain(fold(digraphs)), plain(fold(digraphs.replace(/đ/g, "gj")))])]
}

/** Training names kept aside, so there is something unseen to validate on. */
export const heldOut = (folded: string) => createHash("sha256").update(`validation:${folded}`).digest()[0] < 13
