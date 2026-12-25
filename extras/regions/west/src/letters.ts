/** Cyrillic and Greek letters by their usual sound. What matters is that a name typed in either script ends up as the same key. */
const SOUNDS: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", ё: "e", є: "e", ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "i", ј: "i", к: "k", л: "l", љ: "l", м: "m", н: "n", њ: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", ћ: "c", ђ: "d", у: "u", ў: "u", ф: "f", х: "h", ц: "c", ч: "c", џ: "d", ш: "s", щ: "s", ъ: "a", ы: "i", ь: "", э: "e", ю: "iu", я: "ia", ѓ: "g", ќ: "k", ѕ: "z",
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "t", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n", ξ: "ks", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "i", φ: "f", χ: "h", ψ: "ps", ω: "o",
  ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss", ı: "i", ə: "a", ħ: "h",
}
const GREEK_PAIRS: [RegExp, string][] = [[/ου/g, "u"], [/αυ/g, "av"], [/ευ/g, "ev"], [/μπ/g, "b"], [/γγ/g, "ng"], [/ει|οι/g, "i"], [/αι/g, "e"]]

/** Lower case, no accents, Latin letters, one space wherever there was punctuation. */
export function plain(text: string) {
  let t = text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/['’ʼ`´"“”„«»]/g, "")
  if (/\p{Script=Greek}/u.test(t)) for (const [pair, sound] of GREEK_PAIRS) t = t.replace(pair, sound)
  return t.replace(/[^\x00-\x7f]/gu, (c) => SOUNDS[c] ?? (/[\p{L}\p{N}]/u.test(c) ? c : " ")).replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

/** Letters that people and lists write in more than one way become one. */
const ALIKE: [RegExp, string][] = [
  [/\b(?:saint|sankt|santa|santo|sainte|sao|san|sveti|sveta|sv|sta|sto|ste|st)\b/g, "s"], [/tsch|tch|sch|sh|sz/g, "s"], [/cz|ch|ts|tz/g, "c"], [/zh/g, "z"], [/kh/g, "h"], [/ph/g, "f"], [/th/g, "t"], [/dh/g, "d"], [/ck|q|c/g, "k"],
  [/w/g, "v"], [/[yj]/g, "i"], [/([aou])e/g, "$1"], [/ou/g, "u"], [/(.)\1+/g, "$1"], [/\bh/g, ""], [/i+/g, "i"], [/ /g, ""],
]
/** The key a name is stored under. */
export const key = (text: string) => ALIKE.reduce((t, [from, to]) => t.replace(from, to), plain(text))

/** Levenshtein distance, no further than `most`. */
export function apart(a: string, b: string, most: number) {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1])))
    row = next
  }
  return row[b.length]
}
