const PLAIN: Record<string, string> = {
  ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d", æ: "ae", œ: "oe", ı: "i", þ: "th", ħ: "h", ə: "e", ǝ: "e", ɔ: "o", ɛ: "e", ŋ: "n",
}

/** A query as the letters the channel reads: accents gone, Hangul split, Indic scripts folded onto Devanagari. */
export function symbols(text: string): string {
  let out = ""
  for (const raw of text.normalize("NFKD").toLowerCase()) {
    const c = raw.codePointAt(0)!
    if (c < 128) out += /[a-z0-9]/.test(raw) ? raw : " "
    else if (c >= 0x300 && c < 0x370) continue // Latin, Greek and Cyrillic accents
    else if (c === 0x3099 || c === 0x309a) out = out.slice(0, -1) + (out.at(-1)! + raw).normalize("NFC")
    else if (c >= 0x3041 && c <= 0x3096) out += String.fromCodePoint(c + 0x60) // hiragana as katakana
    else if (c >= 0x900 && c < 0xd80) out += String.fromCodePoint(0x900 + (c & 0x7f))
    else if (PLAIN[raw]) out += PLAIN[raw]
    else if (/[\p{L}\p{N}]/u.test(raw)) out += raw
    else if (/\p{M}/u.test(raw)) {
      if (!((c >= 0x591 && c < 0x5c8) || (c >= 0x610 && c < 0x6ee))) out += raw // Hebrew and Arabic points
    } else if (c !== 0x200c && c !== 0x200d) out += " "
  }
  return out.replace(/ +/g, " ").trim()
}

/** Channels: one per script. Han is read twice, as Chinese and as Japanese; Latin also has a channel for typos. */
export const LATIN = 0
export const HAN = 12
export const KANJI = 13
export const OTHER = 14
export const TYPOS = 15
export const CHANNELS = 16
const SCRIPTS = ["Latin", "Cyrillic", "Arabic", "Hebrew", "Greek", "Devanagari", "Hangul", "Katakana", "Thai", "Armenian", "Georgian", "Ethiopic", "Han"]
const TESTS = SCRIPTS.map((script) => new RegExp(`\\p{Script=${script}}`, "u"))

/** The channel for a string of symbols. A mixed string goes with its rarer script. */
export function channelOf(s: string): number {
  if (/^[a-z0-9 ]*$/.test(s)) return LATIN
  const script = TESTS.findLastIndex((test) => test.test(s))
  return script < 0 ? OTHER : script
}
