/** Spelling codes: 1-26 are a-z, 27 is a space, 28 and up are digits. */
const SPECIAL: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss", ı: "i", ə: "a", ħ: "h", ŋ: "n" }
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
    else if (code >= 0xd800 && code < 0xdc00) letter = unaccented(text[i] + text[++i])
    else letter = (writeOut && WRITTEN_OUT[text[i]]) || unaccented(text[i])
    if (letter !== " " || (out && !out.endsWith(" "))) out += letter
  }
  return out.endsWith(" ") ? out.slice(0, -1) : out
}

/** Codes of a folded string, or 0 letters if any of it is in another script. */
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

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
/** Letters next to each other on a QWERTY keyboard. */
export const adjacent = (a: string, b: string) => {
  const place = (letter: string) => {
    const y = ROWS.findIndex((row) => row.includes(letter))
    return y < 0 ? undefined : { x: ROWS[y].indexOf(letter) + y / 2, y }
  }
  const [p, q] = [place(a), place(b)]
  return !!p && !!q && Math.abs(p.y - q.y) <= 1 && Math.abs(p.x - q.x) <= 1
}
