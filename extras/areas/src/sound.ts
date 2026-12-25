// Writes a name in any of some thirty scripts as the consonants it's made of, so that California, Kalifornien, Калифорния and
// カリフォルニア come out alike. Chinese characters don't spell sounds and stay as they are.

/** What each script's letters stand for, in Unicode's order from the first one given. "-" is silent. */
const ROWS: [first: number, letters: string][] = [
  [0x3b1, "avgdezitiklmnxoprsstifkpo"],
  [0x430, "abvgdejziiklmnoprstufkssss-i-euaeedgeziiilnskiuj"],
  [0x561, "abgdezeetjilkskhzgsmynsospjrsvtrsupkof"],
  [0x5d0, "abgdhuzktikklmmnns-ffsskrst"],
  [0x621, "-aauiaab-ttjhkddrzsssdtz-g"],
  [0x641, "fkklmnhuai"],
  [0xd9a, "kkggnnssjjnnnttddndttddn-dppbbmbyr-l--vssshlf"],
  [0xe01, "kkkkkknsssssydttttndttttnbppfpfpmyrrllusssh-lh"],
  [0xe81, "kk-k-kns-s--n------dttt-nbppfpf-mir-l-u--s---h"],
  [0xf40, "kkggnsss-nttddnttddnppbbmssssusss-yrlsssh-"],
  [0xf90, "kkggnsss-nttddnttddnppbbmssssusss-yrlsssh-"],
  [0x1000, "kkggnsszznnttddnttddnppbbmyrlush-l-"],
  [0x10d0, "abgdevztiklmnopjrstupkgkssszsskjh"],
  [0x1100, "kknttrmppss-sssktph"],
  [0x1161, "aaaaaaaauaaauuaaiu-ii"],
  [0x11a8, "kkknnntlkmlllplmppttnttktp-"],
  [0x1780, "kkkknssssndtdtnttttnbpppmyrlvsssh-l-"],
]
/** Consonants of the nine Indian scripts whose blocks share one layout, from the block's 22nd letter. */
const INDIC = "kkggnssjjnttddnttddnnpfbbmyrrlllvsssh"
/** The Ethiopic consonants, eight letters each. */
const ETHIOPIC = "hlhmsrsskkkkbvtshhnn-kkkkuu-zzyddjgggtsspssfp"
/** Kana from U+3041, small and voiced ones among them. */
const KANA = "aaiiuuaauukkkkkkkkkksssssssssstttsssstttnnnnnhhhhhhhhhhhhhhhmmmmmaauuuurrrrruuaaunuka"
const ODD = "ßs øo æe œe đd ðd þt łl ıi ŋn əa ħh ŧt ɓb ɗd ƙk ɣg ɛe ɔo ɩi ґg ғg қk ҡk ҝg ңn ҥn өo үu ұu һh әa ҳh ҷj ҹj ҙd ҫs ҕg ҭt ҧp ӡz پp چs ڤv گg ژj کk یi ېi ۍi ڭn ۇu ۆu ۈu ۋv ەa ٹt ڈd ڑr ںn ےi ټt ډd ړr ڼn څs ځz ښs ږg ڕr ڵl ێi ৎt ৰr ৱv ൺn ൻn ർr ൽl ൾl"

const table = new Map<number, string>()
for (const [first, letters] of ROWS) [...letters].forEach((l, i) => table.set(first + i, l === "-" ? "" : l))
for (const [letter, sound] of ODD.split(" ").map((pair) => [...pair])) table.set(letter.codePointAt(0)!, sound)

function spell(letter: string) {
  const c = letter.codePointAt(0)!
  const known = table.get(c)
  if (known !== undefined) return known
  if (c < 0x250) return letter
  if (c >= 0x900 && c < 0xd80) {
    const at = c & 0x7f
    if (at < 4) return at === 3 ? "" : "n"
    if (at >= 0x15 && at <= 0x39) return INDIC[at - 0x15]
    return at < 0x15 || (at >= 0x3e && at <= 0x4c) ? "a" : ""
  }
  if (c >= 0x1200 && c < 0x1360) return (ETHIOPIC[(c - 0x1200) >> 3] ?? "") + ["a", "u", "i", "a", "a", "", "u", ""][c & 7]
  if (c >= 0x3041 && c < 0x3100) return KANA[(c - 0x3041) % 0x60] ?? ""
  if (/\p{M}/u.test(letter)) return ""
  return (c >= 0xd80 && c < 0x1100) || (c >= 0x1780 && c < 0x1800) ? "a" : letter
}

const FOLD: [RegExp, string][] = [
  [/μπ/g, "b"], [/ντ/g, "d"], [/γκ/g, "g"], [/ου/g, "u"], // Greek pairs
  [/.\u0e4c/g, ""], // a Thai letter marked as silent
  [/[はひふへほハヒフヘホ][\u3099\u309a]/g, "b"], [/[うウ]\u3099/g, "v"], [/[ふフ]/g, "f"], [/[っッー]/g, ""],
  [/[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670\u0640\u02b0-\u02ff\u200b-\u200f'’‘`´]|(?<!\p{L})ال(?=\p{L}{2})/gu, ""],
]
const SAY: [RegExp, string][] = [
  [/chs/g, "ks"], [/(?<!d)j(?![aeiou])/g, "i"], [/sch|tch|[dt]sch|[sc]h|[cs]z|[zd][hzj](?!$)|t[sz]/g, "s"], [/ph/g, "f"], [/[gk]h|ck|q/g, "k"], [/[td]h/g, "t"], [/x/g, "ks"],
  [/c(?=[eiy])/g, "s"], [/c/g, "k"], [/ng(?![aeiouylr])/g, "n"], [/h/g, ""],
  [/b/g, "p"], [/d/g, "t"], [/g/g, "k"], [/[jz]/g, "s"], [/[vw]/g, "f"], [/y/g, "i"], [/e/g, "a"], [/o/g, "u"], [/n(?=p)/g, "m"],
]
const swap = (text: string, rules: [RegExp, string][]) => rules.reduce((s, [from, to]) => s.replace(from, to), text)

/** Small letters, one space between words, no accents or punctuation. */
export const fold = (text: string) => swap(text.normalize("NFKD").toLowerCase(), FOLD).replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()

/** A folded word in a dozen Latin letters, vowels and all. Letters that sound alike are written as one. */
export const say = (word: string) => swap([...word].map(spell).join(""), SAY).replace(/(.)\1+/gu, "$1")

/** A name in Latin letters, as spelled. */
export const inLatin = (text: string) => [...fold(text)].map(spell).join("")

const isChinese = (text: string) => /\p{Script=Han}/u.test(text)
/** Scripts that write words together, where a word like "province" is only a beginning or an end. */
export const isJoined = (text: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u1100-\u11ff]/u.test(text)

export const sayAll = (words: string[]) => words.map(say).join("").replace(/(.)\1+/gu, "$1")

/** What a name is looked up by. Vowels change most between languages, so they only stay where few consonants are left without them. */
export function keyOf(words: string[]) {
  const said = sayAll(words)
  const bones = said.replace(/[aiu]/g, "")
  return bones.length > 3 || isChinese(bones) ? bones : said
}
