/** The benchmark's idea of "the same string": case, marks and punctuation don't count. */
export const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

// Letters NFKD leaves whole.
const PLAIN: Record<string, string> = { ø: "o", ł: "l", đ: "d", ð: "d", ı: "i", ß: "ss", æ: "ae", œ: "oe", þ: "th", ħ: "h", ə: "a", ŋ: "ng" }
const plain = (s: string) => s.replace(/[øłđðıßæœþħəŋ]/g, (c) => PLAIN[c])

const letters = (s: string) =>
  plain(
    s
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Hangul}\u0300-\u036f]+/gu, (run) => run.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")),
  )

/** What the model reads of a stored name. Unlike fold, this keeps the vowel signs of Indic, Thai and Khmer scripts. */
export const normaliseName = (s: string) => letters(s).replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()

/** What the model reads of a query: separators survive as commas, because they often split a name from its region. */
export const normaliseQuery = (s: string) =>
  letters(s)
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, (run) => (/[,;|/()\t"،、]/.test(run) ? "," : " "))
    .replace(/^[ ,]+|[ ,]+$/g, "")

const SHORT: Record<string, string> = {
  "CA.Alberta": "AB", "CA.British Columbia": "BC", "CA.Manitoba": "MB", "CA.New Brunswick": "NB", "CA.Newfoundland and Labrador": "NL",
  "CA.Nova Scotia": "NS", "CA.Ontario": "ON", "CA.Prince Edward Island": "PE", "CA.Quebec": "QC", "CA.Saskatchewan": "SK",
  "AU.New South Wales": "NSW", "AU.Victoria": "VIC", "AU.Queensland": "QLD", "AU.South Australia": "SA", "AU.Western Australia": "WA", "AU.Tasmania": "TAS",
}
/** The region as the model reads it: its name, and its postal code where people write one. */
export function regionText(p: { country: string; region: string; regionName: string }) {
  const code = p.country === "US" ? p.region : SHORT[`${p.country}.${p.regionName}`]
  return code ? `${code} ${p.regionName}` : p.regionName
}
