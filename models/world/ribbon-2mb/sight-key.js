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

/** Words that people leave out or write in another language. */
const DULL = new Set(
  "the of de la le les du des d l and et y e und der die das den dem del della delle dei degli di da do dos das el los las il lo i gli in at a an en im am zu zum zur von vom van het op al s på och og w na v u z ve ja dan"
    .split(" "),
)

function keyMaker({ words, endings }) {
  const meaning = words, ends = endings
  const longest = Math.max(0, ...Object.keys(ends).map((e) => e.length))
  const seen = new Map()
  /** "nikolaikirche" is "nikolai" and "church". */
  function parts(word) {
    const known = Object.hasOwn(meaning, word) ? meaning[word] : undefined
    if (known) return [known]

    for (let n = Math.min(longest, word.length - (RUNS_ON.test(word) ? 1 : 3)); n > 0; n--) {
      const end = ends[word.slice(-n)]
      if (end) return [...parts(word.slice(0, -n)), end]
    }
    return [word]
  }
  /** Spellings that people mix up, and that hardly ever tell two sights apart. */
  const loose = (
    word,
  ) => (/^[a-z]{4,}$/.test(word)
    ? word.replace(/ph/g, "f").replace(/ck|c(?![eiyh])|q/g, "k").replace(/y/g, "i").replace(/z/g, "s").replace(
      /w/g,
      "v",
    ).replace(/(?<=[^aeiou])h/g, "").replace(/(.)\1+/g, "$1")
    : word)
  function read(word) {
    const known = seen.get(word)
    if (known) return known
    if (seen.size >= 512) seen.clear()
    const out = parts(word).map(loose)
    seen.set(word, out)
    return out
  }
  return (name) => {
    const simple = fold(name.includes("(") ? name.replace(/\([^)]*\)/g, " ") : name)
    if (simple && !/[ ,]/.test(simple)) {
      const single = read(simple)
      return single.length === 1 ? single[0] : [...new Set(single)].sort().join(" ")
    }
    const all = simple.split(/[ ,]+/).filter(Boolean)
    const kept = all.filter((w) => !DULL.has(w))
    const out = (kept.length ? kept : all).flatMap(read)
    return [...new Set(out)].sort().join(" ")
  }
}

export function makePrint(words) {
  const key = keyMaker(words)
  return (name) => {
    const text = key(name)
    let b = 0x9e3779b9
    for (let i = 0; i < text.length; i++) {
      b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b)
      b ^= b >>> 13
    }
    b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35)
    return (b ^ (b >>> 14)) & 0xfffffff
  }
}
