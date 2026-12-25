import { sound } from "./scripts.ts"

const SPECIAL: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss", ẞ: "ss", ı: "i", ə: "a", ħ: "h", ŋ: "n", ɛ: "e", ɔ: "o" }
/** Some gazetteers write these letters out: Köln is also Koeln. */
const WRITTEN_OUT: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", Ä: "ae", Ö: "oe", Ü: "ue", Đ: "gj", đ: "gj" }

const plain = new Map<string, string>()
function unaccented(letter: string) {
  let known = plain.get(letter)
  if (known === undefined) {
    const lower = letter.toLowerCase()
    known = SPECIAL[lower] ?? lower.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]/gu, " ")
    plain.set(letter, known)
  }
  return known
}

export const hasWrittenOut = (text: string) => /[äöüÄÖÜđĐ]/.test(text)

/** Lower case, no accents, and one space wherever there was punctuation. */
export function fold(text: string, writeOut = false) {
  let out = ""
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    let letter: string
    if (code >= 97 && code <= 122) letter = text[i]
    else if (code === 32) letter = " "
    else if (code >= 0xd800 && code < 0xdc00) letter = unaccented(text[i] + text[++i])
    else letter = (writeOut && WRITTEN_OUT[text[i]]) || unaccented(text[i])
    if (letter !== " " || (out && !out.endsWith(" "))) out += letter
  }
  return out.endsWith(" ") ? out.slice(0, -1) : out
}

/** Whether any of the text is in a script other than Latin. */
export const isForeign = (text: string) => /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)

/** Pinyin of a Han character, or "". */
export type ReadHan = (han: string) => string
const SPELLED: Record<string, string> = { S: "sh", Z: "zh", C: "ch", J: "j", c: "ts", x: "kh", N: "ng", Y: "y" }

/** Any script in plain Latin letters, taking each letter's usual sound. Rough, but the same roughness on both sides of a comparison. */
export const romanise = (text: string, readHan: ReadHan) =>
  /^[\x20-\x7e]*$/.test(text)
    ? fold(text)
    : (text.toLowerCase().normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
        .map((word) =>
          word.replace(/[\p{Script=Latin}\p{M}\p{N}]+|[^\p{Script=Latin}]+/gu, (run) => {
            if (/\p{Script=Latin}|\p{N}/u.test(run)) return fold(run)
            if (/^\p{Script=Han}+$/u.test(run)) return [...run].map(readHan).join("")
            return (sound(run, readHan) ?? "")
              .replace(/\[(.)[^\]]*\]\??|(.)\?/g, "$1$2")
              .replace(/[SZCJcxNY]/g, (c) => SPELLED[c])
              .replace(/(.)\1/g, "$1")
          }),
        )
        .join(" ")
        .replace(/[^a-z0-9 ]/g, "")
        .replace(/ +/g, " ")
        .trim()

const SHORT: Record<string, string> = {
  saint: "st", sankt: "st", sainte: "ste", santa: "sta", santo: "sto", mount: "mt", fort: "ft", north: "n", south: "s", east: "e", west: "w", am: "a", an: "a", upon: "on",
}
const LONG = new RegExp(`\\b(?:${Object.keys(SHORT).join("|")})\\b`)
/** One spelling for words that people write both long and short. */
export const abbreviate = (key: string) => (LONG.test(key) ? key.replace(/[a-z]+/g, (word) => SHORT[word] ?? word) : key)

/** Letter codes: 1-26 are a-z, 27 is a space, 28 and up are digits. Returns 0 if any of the text is in another script. */
export function spell(folded: string, into: Uint8Array) {
  let n = 0
  for (let i = 0; i < folded.length && n < into.length; i++) {
    const code = folded.charCodeAt(i)
    if (code >= 97 && code <= 122) into[n++] = code - 96
    else if (code === 32) into[n++] = 27
    else if (code >= 48 && code <= 57) into[n++] = code - 20
    else return 0
  }
  return n
}

const CODES = Uint8Array.from({ length: 128 }, (_, c) => (c >= 97 && c <= 122 ? c - 96 : c >= 65 && c <= 90 ? c - 64 : c >= 48 && c <= 57 ? c - 20 : 27))
/** A word of up to six letters as one number. */
const wordKey = (codes: ArrayLike<number>, from: number, to: number) => {
  let key = 0
  for (let i = from; i < to; i++) key = (key << 5) | codes[i]
  return key
}
const toCodes = (text: string) => {
  const codes = new Uint8Array(text.length)
  return codes.subarray(0, spell(text, codes))
}
const SHORT_CODES = new Map(Object.entries(SHORT).map(([long, short]) => [wordKey(toCodes(long), 0, long.length), toCodes(short)]))
const CITY = wordKey(toCodes("city"), 0, 4)

/**
 * Reads names, one a line, straight from UTF-8 into letter codes, which is several times faster than going through strings. Calls `add`
 * with every spelling of each name: the plain one, then with umlauts written out, abbreviated, or without "City" where those differ.
 */
export function readNames(bytes: Uint8Array, add: (codes: Uint8Array, length: number, i: number, kind: "plain" | "written out" | "abbreviated" | "without city") => void) {
  const known = new Map<number, { plain: Uint8Array; written: Uint8Array | undefined }>()
  const foreign = (point: number) => {
    let codes = known.get(point)
    if (!codes) {
      const letter = String.fromCodePoint(point)
      known.set(point, (codes = { plain: /[\p{L}\p{N}]/u.test(letter) ? toCodes(fold(letter)) : /\p{M}/u.test(letter) ? new Uint8Array() : Uint8Array.of(27), written: hasWrittenOut(letter) ? toCodes(fold(letter, true)) : undefined }))
    }
    return codes
  }
  const [plain, written, short] = [new Uint8Array(1024), new Uint8Array(1024), new Uint8Array(1024)]
  // Letters so far in each buffer, where the current word starts, and which name this is.
  let [n, w, s, word, i] = [0, 0, 0, 0, 0]
  let [umlauts, shortened] = [false, false]
  const endWord = () => {
    const length = n - word
    const swap = length > 1 && length < 7 ? SHORT_CODES.get(wordKey(plain, word, n)) : undefined
    if (swap) {
      shortened = true
      short.set(swap, s)
      s += swap.length
    } else for (let k = word; k < n; k++) short[s++] = plain[k]
  }
  for (let at = 0; at <= bytes.length; ) {
    const byte = at < bytes.length ? bytes[at++] : (at++, 10)
    if (byte === 10) {
      if (n && plain[n - 1] === 27) n--, w--
      else endWord()
      if (s && short[s - 1] === 27) s--
      add(plain, n, i, "plain")
      if (umlauts) add(written, w, i, "written out")
      if (shortened) add(short, s, i, "abbreviated")
      if (n > 6 && plain[n - 5] === 27 && wordKey(plain, n - 4, n) === CITY) add(plain, n - 5, i, "without city")
      ;[n, w, s, word, umlauts, shortened] = [0, 0, 0, 0, false, false]
      i++
      continue
    }
    if (n > 900) continue
    if (byte < 128) {
      const code = CODES[byte]
      if (code !== 27) plain[n++] = written[w++] = code
      else if (n && plain[n - 1] !== 27) {
        endWord()
        plain[n++] = written[w++] = short[s++] = 27
        word = n
      }
      continue
    }
    let point: number
    if (byte < 0xe0) point = ((byte & 31) << 6) | (bytes[at++] & 63)
    else if (byte < 0xf0) point = ((byte & 15) << 12) | ((bytes[at++] & 63) << 6) | (bytes[at++] & 63)
    else point = ((byte & 7) << 18) | ((bytes[at++] & 63) << 12) | ((bytes[at++] & 63) << 6) | (bytes[at++] & 63)
    const letter = foreign(point)
    if (letter.plain[0] === 27) {
      if (n && plain[n - 1] !== 27) {
        endWord()
        plain[n++] = written[w++] = short[s++] = 27
        word = n
      }
      continue
    }
    umlauts ||= letter.written !== undefined
    for (const code of letter.plain) plain[n++] = code
    for (const code of letter.written ?? letter.plain) written[w++] = code
  }
}

/** Levenshtein distance. */
export function difference(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1])))
    row = next
  }
  return row[b.length]
}
