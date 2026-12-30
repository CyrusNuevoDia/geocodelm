import type { Reading, Rewrite } from "./rules.ts"

const LETTERS: Record<string, string> = {
  ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", æ: "ae", œ: "oe", ı: "i", þ: "th", ħ: "h", ŧ: "t", ŋ: "n", ə: "a", ʻ: "", ʼ: "", "’": "", ى: "ي", ی: "ي", ک: "ك", ة: "ه",
}
const SPECIAL = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g")
// Accents of Latin, Greek and Cyrillic, kana voicing, and Arabic and Hebrew vowel points. Marks in Indian and South-East Asian scripts are vowels, so they stay.
const ACCENTS = /[\u0300-\u036f\u3099\u309a\u064b-\u065f\u0670\u0591-\u05c7]+/g
const PLAIN = /^[a-z0-9 ]*$/

/** Lower case without accents, words separated by one space. Commas, brackets and the like become ",". */
export function fold(text: string): string {
  const lower = text.toLowerCase()
  if (PLAIN.test(lower) && !lower.includes("  ")) return lower.trim()
  return lower
    .normalize("NFKD")
    .replace(ACCENTS, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(SPECIAL, (c) => LETTERS[c])
    .replace(/[,;/|()[\]{}\n\t、，；（）「」【】]+/g, ",")
    .replace(/[^\p{L}\p{M}\p{N},]+/gu, " ")
    .replace(/ ?,[ ,]*/g, ",")
    .replace(/^[ ,]+|[ ,]+$/g, "")
}

const compile = (list: Rewrite[] = []) => list.map(([pattern, to]) => [new RegExp(pattern, "gu"), to] as const)

/** Folding with a country's rules on top: one function for names, one for searches. */
export function folder(reading: Reading) {
  const pairs = [...(reading.letters ?? "")]
  const letters = new Map(pairs.flatMap((c, i) => (i % 2 ? [] : [[c, pairs[i + 1]] as const])))
  const [both, search] = [compile(reading.both), compile(reading.search)]
  const rewrite = (text: string, list: ReturnType<typeof compile>) => list.reduce((t, [pattern, to]) => t.replace(pattern, to), text)
  const name = (text: string) => {
    let folded = fold(text)
    if (letters.size) folded = Array.from(folded, (c) => letters.get(c) ?? c).join("")
    return both.length ? rewrite(folded, both).replace(/ {2,}/g, " ").trim() : folded
  }
  return { name, search: (text: string) => rewrite(name(text), search) }
}

/** Han, kana, hangul, Thai, Lao, Burmese, Khmer and Tibetan: names there run on without spaces, or may. */
export const RUNS_ON = /[\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/
