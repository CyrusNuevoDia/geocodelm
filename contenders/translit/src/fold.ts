/** Letters NFKD leaves whole. Anything else outside a-z0-9 is dropped from a key. */
const LETTERS: Record<string, string> = {
  ı: "i", ł: "l", ø: "o", đ: "d", ð: "d", æ: "ae", œ: "oe", ß: "ss", þ: "th", ħ: "h", ə: "a", ǝ: "a",
  ɔ: "o", ɛ: "e", ƒ: "f", ŋ: "ng", ƴ: "y", ɓ: "b", ɗ: "d", ɖ: "d", ŧ: "t", ƶ: "z", ʼ: "", ʻ: "",
}

/** Lower case, accents off, every other script kept whole: its vowel signs are marks too. */
export const fold = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f\u200b-\u200f'’‘ʼʻʹʿʾ`]/g, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim()

/** The a-z0-9 key a name is searched by. */
export const keyOf = (s: string) => fold(s).replace(/[^a-z0-9]/g, (c) => LETTERS[c] ?? "")

/** The German-style spelling of a name with ä, ö or ü, or "" when it has none. */
export const umlautKey = (s: string) => {
  const spelled = s.normalize("NFD").replace(/([aou])\u0308/gi, "$1e")
  return spelled === s.normalize("NFD") ? "" : keyOf(spelled)
}
