// The areas with every name they go by, and the words that only say what sort of area it is ("Province", "oblast", "省").
import { readFileSync } from "node:fs"
import { fold, isJoined, keyOf, say } from "../src/sound.ts"

export type Area = {
  id: number; kind: "country" | "region"; country: string; code: string; iso3?: string; name: string; population: number; km2: number
  /** Every name it has, folded. The first is the one we answer with. */
  folds: string[]
}
export type Town = { country: string; code: string; population: number; name: string; folds: string[] }

const lines = (path: string) => readFileSync(path, "utf8").trimEnd().split("\n")
// Codes, and names with digits in them, aren't names people type.
const usable = (n: string) => !/\d/.test(n) && [...n].length > 2 || isJoined(fold(n))

export const towns: Town[] = lines("data/geonames/cities500.txt").map((l) => l.split("\t")).filter((c) => !/^PPL[HWQX]$|^PPLCH$/.test(c[7])).map((c) => ({
  country: c[8], code: c[10], population: +c[14], name: c[1], folds: [...new Set([c[1], c[2], ...c[3].split(",")].filter(usable).map(fold))].filter(Boolean),
}))
const settled = Map.groupBy(towns, (t) => `${t.country}.${t.code}`)
export const areas: Area[] = lines("data/areas/areas.jsonl").map((l) => JSON.parse(l)).map((a) => ({
  ...a,
  population: a.population || (settled.get(`${a.country}.${a.code}`) ?? []).reduce((sum, t) => sum + t.population, 0) || 1,
  folds: [...new Set([a.name, a.own, a.plain, ...a.names].filter((n) => n === a.name || usable(n)).map(fold))].filter(Boolean),
}))

/** Each way to leave out one word, or for scripts without spaces one beginning or end. */
export function* without(name: string): Generator<[word: string, rest: string]> {
  const words = name.split(" ")
  if (words.length > 1) for (let i = 0; i < words.length; i++) yield [keyOf([words[i]]), words.toSpliced(i, 1).join(" ")]
  else if (isJoined(name)) for (let n = 1; n < Math.min(name.length - 1, 12); n++) {
    // A lone vowel sign says nothing, and the keys leave it out anyway.
    const [start, end] = [name.slice(0, n), name.slice(-n)]
    if (/[^aiu]/.test(say(start))) yield [`<${start}`, name.slice(n)]
    if (/[^aiu]/.test(say(end))) yield [`>${end}`, name.slice(0, -n)]
  }
}

/** Words that can go without changing which area is meant, learned from areas that go by both the longer and the shorter name. */
export function learnWords(least = 4) {
  let words = new Set<string>()
  // Twice, because "State of California" only shows that "state" can go once "of" is known to.
  for (let round = 0; round < 2; round++) {
    const seen = new Map<string, { kept: Set<number>; all: Set<number>; bad: number }>()
    const of = (w: string) => seen.get(w) ?? seen.set(w, { kept: new Set(), all: new Set(), bad: 0 }).get(w)!
    const key = (name: string) => {
      const kept = name.split(" ").filter((w) => !words.has(keyOf([w])))
      return keyOf(kept.length ? kept : name.split(" "))
    }
    const owners = new Set(areas.flatMap((a) => a.folds.map(key)))
    for (const a of areas) {
      const own = new Set(a.folds.map(key))
      for (const f of a.folds) for (const [word, rest] of without(f)) {
        of(word).all.add(a.id)
        if (own.has(key(rest))) of(word).kept.add(a.id)
      }
    }
    // "Panama City" isn't Panama, so a word that makes towns look like areas has to stay.
    for (const t of towns) if (t.population >= 20000 && t.folds.length) for (const [word, rest] of without(t.folds[0])) if (seen.has(word) && owners.has(key(rest))) of(word).bad++
    words = new Set([...seen].filter(([w, s]) => w && s.kept.size >= least && s.kept.size > 0.35 * s.all.size && s.kept.size > 3 * s.bad).map(([w]) => w))
  }
  const everywhere = new Map<string, Set<number>>()
  for (const a of areas) for (const f of a.folds) for (const [word] of without(f)) (everywhere.get(word) ?? everywhere.set(word, new Set()).get(word)!).add(a.id)
  trim(words, everywhere)
  for (const word of townWords) words.delete(word)
  // Not an area's own name, or "Karachi, Pakistan" would be a kind of Karachi.
  for (const a of areas) words.delete(keyOf([a.folds[0]]))
  for (const word of countryWords) words.delete(word)
  return words
}

/** Sizeable towns with a name of one word, which can't stand for anything else. */
const townWords = new Set(towns.filter((t) => t.population >= 50000 && t.folds.length && !t.folds[0].includes(" ")).map((t) => keyOf([t.folds[0]])))

/** What countries are called in one word, by at least three of their names. All of Jamaica's parishes are named after a saint, but it isn't one. */
const countryWords = new Set(areas.filter((a) => a.kind === "country").flatMap((a) => {
  const keys = a.folds.filter((f) => !f.includes(" ")).map((f) => keyOf([f]))
  return [keyOf(a.folds[0].split(" ")), ...keys.filter((k) => keys.filter((other) => other === k).length > 2)]
}))

/** Of beginnings that nest ("หม", "หมู่", "หมู่เกาะ"), keeps the longest that's nearly as common. The same for endings. */
function trim(found: Set<string> | Map<string, string>, seen: Map<string, Set<number>>) {
  const affixes = [...found.keys()].filter((w) => /^[<>]/.test(w))
  for (const short of affixes) if (affixes.some((long) => long.length > short.length && long[0] === short[0] && (short[0] === "<" ? long.startsWith(short) : long.endsWith(short.slice(1))) && seen.get(long)!.size > 0.6 * seen.get(short)!.size)) found.delete(short)
}

/** Words that turn up in many areas' English names, and the letter that stands for each in a key. */
const PARTS: Record<string, string> = {
  north: "N", northern: "N", south: "S", southern: "S", east: "E", eastern: "E", west: "W", western: "W", central: "C", centre: "C", center: "C",
  northeast: "EN", northeastern: "EN", northwest: "NW", northwestern: "NW", southeast: "ES", southeastern: "ES", southwest: "SW", southwestern: "SW",
  upper: "U", lower: "L", new: "Q", saint: "T", st: "T", island: "I", islands: "I", city: "Y", great: "G", greater: "G", grand: "G", river: "R", capital: "K",
}
/** What those words are in other languages, learned from the areas that have them: "oriental" is in the other names of eastern places. */
export function learnParts(words: Set<string>) {
  const holders = new Map<string, Set<number>>()
  const seen = new Map<string, Set<number>>()
  for (const a of areas) {
    for (const w of a.folds[0].split(" ")) if (PARTS[w]) (holders.get(PARTS[w]) ?? holders.set(PARTS[w], new Set()).get(PARTS[w])!).add(a.id)
    for (const f of a.folds) for (const [word] of without(f)) (seen.get(word) ?? seen.set(word, new Set()).get(word)!).add(a.id)
  }
  const parts = new Map<string, string>()
  for (const [word, all] of seen) {
    if (all.size < 4 || !word) continue
    const [best, share] = [...holders].map(([part, have]) => [part, [...all].filter((id) => have.has(id)).length / all.size] as const).sort((a, b) => b[1] - a[1])[0]
    if (share >= 0.6) parts.set(word, best)
  }
  trim(parts, seen)
  for (const word of [...townWords, ...countryWords]) parts.delete(word)
  for (const [word, part] of Object.entries(PARTS)) parts.set(keyOf([word]), part)
  for (const word of parts.keys()) words.delete(word)
  return parts
}
