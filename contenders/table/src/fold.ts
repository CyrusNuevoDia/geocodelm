export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

const PLAIN: Record<string, string> = { ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", æ: "ae", œ: "oe", ı: "i", þ: "th", ħ: "h", ə: "e" }
const GERMAN: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", Ä: "ae", Ö: "oe", Ü: "ue" }

/** The spellings a stored name answers to: plain letters, and the German style of writing umlauts out. */
export function spellings(name: string): string[] {
  if (/^[a-z ]*$/i.test(name)) return [name.toLowerCase()]
  const plain = (s: string) => fold(s).replace(/[ßøłđðæœıþħə]/g, (c) => PLAIN[c])
  return [...new Set([fold(name), plain(name), plain(name.normalize("NFC").replace(/[äöüÄÖÜ]/g, (c) => GERMAN[c]))])]
}
