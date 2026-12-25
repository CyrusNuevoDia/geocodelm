// node extras/text/build/words.ts <package>   ->   src/made/words.ts
//
// written.txt has the words that decide whether a name is a place. This adds the words that Chromium's own menus and messages use, in the
// same languages, and keeps only words that some place or region is also called: nothing else can be mistaken for one.
import { readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync } from "node:zlib"
import { readNames } from "../src/names.ts"
import { read } from "./files.ts"
import { CHANCE, hash, plain } from "../src/hash.ts"
import { messages } from "./messages.ts"

const files = read(process.argv[2])
const names = readNames(files)
const UNSPACED = new Set(["ja", "zh"])
/** Menus in these languages have English words in them too. */
const OWN: Record<string, RegExp> = { he: /^\p{sc=Hebrew}+$/u, uk: /^\p{sc=Cyrillic}+$/u, el: /^\p{sc=Greek}+$/u, ko: /^\p{sc=Hangul}+$/u, hi: /^[\p{sc=Devanagari}\p{M}]+$/u, ru: /^\p{sc=Cyrillic}+$/u, ar: /^[\p{sc=Arabic}\p{M}]+$/u, ja: /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]+$/u, zh: /^\p{sc=Han}+$/u }

/** How often each word is written small, or, for languages that don't, how often it's written at all. */
function count(language: string) {
  const counts = new Map<string, number>()
  const words = new Intl.Segmenter(language, { granularity: "word" })
  // Every other message: build/learn.ts uses the rest as texts that name no place.
  for (const message of messages(language).filter((_, i) => i % 2)) {
    let first = true
    for (const { segment, isWordLike } of words.segment(message.normalize("NFC"))) {
      if (!isWordLike) { if (/[.!?:\n"“„«]/.test(segment)) first = true; continue }
      const small = segment === segment.toLowerCase()
      if (!/\p{N}/u.test(segment) && (OWN[language]?.test(segment) ?? true) && (small || (language === "de" && !first))) counts.set(segment.toLowerCase(), (counts.get(segment.toLowerCase()) ?? 0) + 1)
      first = false
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1])
}

const lists: Record<string, Record<string, string[]>> = {}
for (const line of readFileSync(new URL("written.txt", import.meta.url), "utf8").split("\n")) {
  const [, language, kind, words] = /^(\w\w) (\w+) (.+)$/.exec(line) ?? []
  if (kind) (lists[language] ??= {})[kind] = [...new Set([...(lists[language][kind] ?? []), ...words.split(" ").filter(Boolean).map((w) => w.toLowerCase())])]
}
const taken = (word: string) => names.find(word).length > 0 || names.area(word) !== undefined
const languages = Object.keys(lists)
const long: Record<"common" | "given" | "usual", Map<string, number>> = { common: new Map(), given: new Map(), usual: new Map() }
const lines: string[] = []
languages.forEach((language, i) => {
  const kinds = lists[language]
  const unspaced = UNSPACED.has(language)
  const counted = count(language)
  const often = counted.filter(([word, n]) => n >= (unspaced ? 4 : 2) && word.length > (unspaced ? 1 : 2) && taken(word)).map(([word]) => word)
  const written = (kinds.common ?? []).filter(taken)
  // The commonest words of all tell which language a text is in.
  const usual = unspaced ? [] : [...(kinds.usual ?? []), ...counted.filter(([w]) => w.length > 1).slice(0, 30).map(([w]) => w)]
  const add = (kind: keyof typeof long, words: string[]) => { for (const word of words.map(plain)) long[kind].set(word, (long[kind].get(word) ?? 0) | (1 << i)) }
  add("common", [...written, ...often])
  add("given", kinds.given ?? [])
  add("usual", usual)
  console.log(`${language}: ${counted.length} words in Chromium, ${often.length} of them also places, ${written.length} of ${(kinds.common ?? []).length} written ones`)
  const short = Object.entries(kinds).filter(([kind]) => !(kind in long))
  for (const [kind, words] of short.length ? short : [["to", []] as [string, string[]]]) lines.push([language, kind, ...words.map(plain).sort()].join(" "))
})

/** Towns of over 65,000 people, so that chance never makes a word of one. */
const towns: string[] = []
const [places] = new Uint32Array(files["places.bin"].slice(0, 4))
for (let id = 0; id < places; id++) {
  const { name } = names.town(id)
  if (!/[\s-]/.test(name) && names.find(name).some((h) => h.id === id && h.size > 16)) towns.push(plain(name))
}

/** A sorted list of hashes: the low and the high byte of each gap, which languages it's in, and the table those numbers point to. */
function pack(words: Map<string, number>, chance: number) {
  const masks = new Map<number, number>()
  const at = (word: string) => Math.floor((hash(word) / 2 ** 32) * words.size * chance)
  for (const [word, mask] of words) masks.set(at(word), (masks.get(at(word)) ?? 0) | mask)
  let dropped = 0
  for (const town of towns) if (!words.has(town) && masks.delete(at(town))) dropped++
  console.log(`${dropped} of ${words.size} words left out, because a town has their hash`)
  // Two words on one hash would change the count that the hashes are scaled by, so pad with hashes nobody has.
  for (let h = 0; masks.size < words.size; h++) if (!masks.has(h)) masks.set(h, 0)
  const times = new Map<number, number>()
  for (const mask of masks.values()) times.set(mask, (times.get(mask) ?? 0) + 1)
  const table = [...times].sort((a, b) => b[1] - a[1]).slice(0, 256).map(([mask]) => mask)
  /** Past the 256 commonest sets of languages, the one with the most in common. */
  const bits = (n: number) => n.toString(2).replaceAll("0", "").length
  const nearest = (mask: number) => table.indexOf(mask) >= 0 ? table.indexOf(mask) : table.reduce((best, t, i) => (bits((t ^ mask) >>> 0) < bits((table[best] ^ mask) >>> 0) ? i : best), 0)
  const sorted = [...masks].sort((a, b) => a[0] - b[0])
  const gaps = sorted.map(([h], i) => h - (sorted[i - 1]?.[0] ?? 0))
  if (gaps.some((g) => g >= 65536)) throw Error("a gap needs more than two bytes")
  const text = (bytes: number[]) => Buffer.from(bytes).toString("base64")
  return [text(gaps.map((g) => g % 256)), text(gaps.map((g) => g >> 8)), text(sorted.map(([, mask]) => nearest(mask))), table.map((mask) => mask.toString(36)).join(" ")]
}
const source = `// Made by build/words.ts.\nexport const WORDS = ${JSON.stringify(lines.join("\n"))}\nexport const COMMON = ${JSON.stringify(pack(long.common, CHANCE.common))}\nexport const GIVEN = ${JSON.stringify(pack(long.given, CHANCE.given))}\nexport const USUAL = ${JSON.stringify(pack(long.usual, CHANCE.usual))}\n`
writeFileSync(new URL("../src/made/words.ts", import.meta.url), source)
console.log(`${long.common.size} common words, ${long.given.size} first names, ${long.usual.size} to tell languages by: ${brotliCompressSync(source).length} bytes compressed`)
