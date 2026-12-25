/** The benchmark's idea of "the same string": case, marks and punctuation don't count. */
export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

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

/** What the model reads. Unlike fold, this keeps the vowel signs of Indic, Thai and Khmer scripts. */
export const normalise = (s: string) =>
  plain(
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Hangul}\u0300-\u036f]+/gu, (run) => run.normalize("NFKD").replace(/[\u0300-\u036f]/g, ""))
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
      .trim(),
  )
