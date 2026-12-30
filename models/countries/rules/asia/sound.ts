// How names are said and spelled. Every spelling of one name should give one key, so packs hold a name once.

/** Small letters without marks. Han, kana and Hangul are left as they are, and katakana becomes hiragana. */
export function plain(text: string) {
  let out = ""
  for (const c of text.normalize("NFKC").toLowerCase()) {
    if (c >= "ァ" && c <= "ヶ") out += String.fromCharCode(c.charCodeAt(0) - 96)
    else if (c < "\u0250" || (c >= "\u1e00" && c < "\u2000")) out += c.normalize("NFKD").replace(/\p{M}/gu, "")
    else out += c
  }
  return out
}

const KANA: Record<string, string> = {}
for (const [first, line] of Object.entries({
  "": "あいうえお", k: "かきくけこ", s: "さしすせそ", t: "たちつてと", n: "なにぬねの", h: "はひふへほ", m: "まみむめも", r: "らりるれろ", g: "がぎぐげご", z: "ざじずぜぞ", d: "だぢづでど", b: "ばびぶべぼ", p: "ぱぴぷぺぽ",
})) [...line].forEach((c, i) => { KANA[c] = first + "aiueo"[i] })
Object.assign(KANA, { や: "ya", ゆ: "yu", よ: "yo", わ: "wa", ゐ: "i", ゑ: "e", を: "o", ん: "n", ぢ: "zi", づ: "zu", ゔ: "bu", ゃ: "ya", ゅ: "yu", ょ: "yo", ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o", ゎ: "wa", ゕ: "ka", ゖ: "ke" })

/** Latin letters for each kana, one piece a character, so positions stay known: きょう is "ky", "o", "u". */
export function romaji(kana: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < kana.length; i++) {
    const c = kana[i], next = KANA[kana[i + 1]] ?? ""
    if (c === "っ") out.push(next.slice(0, 1))
    else if (c === "ー") out.push(out.at(-1)?.slice(-1) ?? "")
    else if ("ゃゅょ".includes(kana[i + 1] ?? "-") && KANA[c]?.endsWith("i")) out.push(KANA[c].slice(0, -1) + "y")
    else if ("ゃゅょ".includes(c) && /y$/.test(out.at(-1) ?? "")) out.push(KANA[c].slice(1))
    else out.push(KANA[c] ?? "")
  }
  return out
}

/** Hepburn and other spellings to one, long vowels short: Ōsaka, Oosaka and Ohsaka. */
const japanese = (s: string) =>
  s.replace(/oh(?![aiueoy])/g, "o").replace(/o[ou]+/g, "o").replace(/uu+/g, "u").replace(/tch/g, "cch").replace(/cch/g, "ttiy").replace(/ssh/g, "ssiy").replace(/sh/g, "siy").replace(/ch/g, "tiy").replace(/iyi/g, "i").replace(/iy/g, "y")
    .replace(/ts/g, "t").replace(/f/g, "h").replace(/j(?=[aueo])/g, "zy").replace(/j/g, "z").replace(/zyy/g, "zy").replace(/dz/g, "z").replace(/m(?=[bpm])/g, "n").replace(/aa+/g, "a")

/** The present spelling and the old one (Busan and Pusan, Gyeongju and Kyŏngju). */
const korean = (s: string) =>
  s.replace(/sh(?=i)/g, "s").replace(/ch|j/g, "c").replace(/eo/g, "o").replace(/eu/g, "u").replace(/wo/g, "o").replace(/b/g, "p").replace(/d/g, "t").replace(/g/g, "k").replace(/r/g, "l").replace(/ll/g, "l").replace(/nk(?=[aeiouyw])/g, "nk").replace(/(.)\1/g, "$1")

const chinese = (s: string) => s.replace(/lyu|lv/g, "lu").replace(/nyu|nv/g, "nu")

export const spellings: Record<string, (s: string) => string> = { JP: japanese, KR: korean, CN: chinese, TW: chinese, HK: chinese, MO: chinese }

/** Wade-Giles without its marks, as Taiwan writes most of its towns: Hsinchu, Kaohsiung. One syllable of pinyin at a time. */
export function wade(syllable: string) {
  const [, head, rest] = syllable.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw]?)(.*)$/)!
  const first = ({ b: "p", d: "t", g: "k", zh: "ch", j: "ch", q: "ch", x: "hs", z: "ts", c: "ts", r: "j" } as Record<string, string>)[head] ?? head
  let end = rest
  if (/^(zh|ch|sh|r)$/.test(head) && rest === "i") end = "ih"
  else if (/^[zcs]$/.test(head) && rest === "i") return { z: "tzu", c: "tzu", s: "ssu" }[head as "z"]!
  else if (rest === "ong") end = "ung"
  else if (rest === "ian") end = "ien"
  else if (rest === "ie") end = "ieh"
  else if (rest === "e" && !/^[gkh]$/.test(head)) end = "e"
  else if (rest === "e") end = head === "h" ? "o" : "o"
  else if (rest === "uo" && !/^(g|k|h|sh)$/.test(head)) end = "o"
  else if (rest === "ui" && /^[gk]$/.test(head)) end = "uei"
  else if (head === "y" && rest === "an") end = "en"
  else if (head === "y" && rest === "e") end = "eh"
  else if (head === "y" && rest === "ou") end = "u"
  else if (head === "y" && rest === "i") return "i"
  else if (/^[jqx]$/.test(head) && rest === "iong") end = "iung"
  return first + end
}

const HEADS = "g kk n d tt r m b pp s ss  j jj ch k t p h".split(" ")
const BODIES = "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split(" ")
// What is heard at the end of a syllable: closed, and what moves over to a following vowel.
const TAILS = " k k k n n n t l k m l l l p l m p p t t ng t t k t p t".split(" ")
const MOVED = " |g|kk|ks|n|nj|nh|d|r|lg|lm|lb|ls|lt|lp|r|m|b|bs|s|ss|ng|j|ch|k|t|p|".split("|")

/** Hangul to Latin letters by the official rules, one piece a character: 종로 is "jong", "no". */
export function hangul(text: string[]): string[] {
  return text.map((c, i) => {
    const at = c.charCodeAt(0) - 0xac00
    if (!(at >= 0 && at < 11172)) return c
    const before = (text[i - 1]?.charCodeAt(0) ?? 0) - 0xac00, after = (text[i + 1]?.charCodeAt(0) ?? 0) - 0xac00
    let head = HEADS[Math.floor(at / 588)], tail = TAILS[at % 28]
    if (before >= 0 && before < 11172) {
      const last = TAILS[before % 28]
      if (head === "r" && last) head = last === "n" || last === "l" ? "l" : "n"
      else if (head === "n" && last === "l") head = "l"
    }
    if (after >= 0 && after < 11172 && at % 28) {
      const next = Math.floor(after / 588)
      if (next === 11) tail = MOVED[at % 28].trim()
      else if (next === 2 || next === 6 || next === 5) tail = ({ k: "ng", t: "n", p: "m" } as Record<string, string>)[tail] ?? tail
      if (tail === "n" && next === 5) tail = "l"
    }
    return head + BODIES[Math.floor((at % 588) / 28)] + tail
  })
}
