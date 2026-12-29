const LETTERS = {
  ß: "ss",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  æ: "ae",
  œ: "oe",
  ı: "i",
  þ: "th",
  ħ: "h",
  ŧ: "t",
  ŋ: "n",
  ə: "a",
  ʻ: "",
  ʼ: "",
  "’": "",
  ى: "ي",
  ی: "ي",
  ک: "ك",
  ة: "ه",
}
const SPECIAL = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g")
// Accents of Latin, Greek and Cyrillic, kana voicing, and Arabic and Hebrew vowel points. Marks in Indian and South-East Asian scripts are vowels, so they stay.
const ACCENTS = /[\u0300-\u036f\u3099\u309a\u064b-\u065f\u0670\u0591-\u05c7]+/g
const PLAIN = /^[a-z0-9 ]*$/

/** Lower case without accents, words separated by one space. Commas, brackets and the like become ",". */
function fold(text) {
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

const RUNS_ON =
  /[\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/

// Turns a name of a sight into the key it is stored and looked up under, so that "Museo del Prado", "Prado Museum" and "the prado museum" are one.
// The builder and the reader both use this, so a change here means new packs.

/** Words that people leave out or write in another language. */
const DULL = new Set(
  "the of de la le les du des d l and et y e und der die das den dem del della delle dei degli di da do dos das el los las il lo i gli in at a an en im am zu zum zur von vom van het op al s på och og w na v u z ve ja dan".split(
    " ",
  ),
)

const ALL = { sort: true, words: true, endings: true, loose: true }

function keyMaker({ words, endings }, steps = ALL) {
  const meaning = Object.setPrototypeOf(words, null),
    ends = new Map(Object.entries(endings))
  const longest = Math.max(0, ...[...ends.keys()].map((e) => e.length))
  const seen = new Map()
  /** "nikolaikirche" is "nikolai" and "church". */
  function parts(word) {
    const known = steps.words ? meaning[word] : undefined
    if (known) return [known]
    if (steps.endings)
      for (let n = Math.min(longest, word.length - (RUNS_ON.test(word) ? 1 : 3)); n > 0; n--) {
        const end = ends.get(word.slice(-n))
        if (end) return [...parts(word.slice(0, -n)), end]
      }
    return [word]
  }
  /** Spellings that people mix up, and that hardly ever tell two sights apart. */
  const loose = (word) =>
    steps.loose && /^[a-z]{4,}$/.test(word)
      ? word
          .replace(/ph/g, "f")
          .replace(/ck|c(?![eiyh])|q/g, "k")
          .replace(/y/g, "i")
          .replace(/z/g, "s")
          .replace(/w/g, "v")
          .replace(/(?<=[^aeiou])h/g, "")
          .replace(/(.)\1+/g, "$1")
      : word
  function read(word) {
    const known = seen.get(word)
    if (known) return known
    if (seen.size >= 1024) seen.clear()
    const out = parts(word).map(loose)
    seen.set(word, out)
    return out
  }
  return (name) => {
    const all = fold(name.replace(/\([^)]*\)/g, " "))
      .split(/[ ,]+/)
      .filter(Boolean)
    const kept = steps.sort ? all.filter((w) => !DULL.has(w)) : all
    const out = (kept.length ? kept : all).flatMap(read)
    return steps.sort ? [...new Set(out)].sort().join(" ") : out.join("")
  }
}

function hash(key) {
  let [a, b] = [0x811c9dc5, 0x9e3779b9]
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x85ebca6b)
    b ^= b >>> 13
  }
  a = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d)
  b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35)
  return [(a ^ (a >>> 13)) >>> 0, (b ^ (b >>> 14)) >>> 0]
}

export function makePrint(words) {
  const key = keyMaker(words)
  return (s) => hash(key(s))[1] & 0xfffffff
}
