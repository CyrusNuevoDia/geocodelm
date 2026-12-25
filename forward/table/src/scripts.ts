import { compile } from "./rewrite.ts"

/**
 * Every script is rewritten into the alphabet of sounds.ts plus two marks:
 * "[xh]" lists the possible sounds of one letter, likeliest first, and "u?" is a sound that is often not there.
 * parseSounds in patterns.ts reads it.
 */

/** Pairs a list of letters with a list of sounds; "-" is silent. */
const zip = (letters: string, sounds: string) => {
  const to = sounds.split(" ")
  if (to.length !== [...letters.replace(/\s/g, "")].length) throw Error(`${to.length} sounds for ${letters}`)
  return new Map([...letters.replace(/\s/g, "")].map((letter, i) => [letter, to[i] === "-" ? "" : to[i]]))
}

const CYRILLIC = compile(
  "а>a б>b в>[vw] г>[gh] д>d е(аеиоуыэюя)>e е>e ^е>y?e ё>[oe] ж>[ZJ] з>z и>i й>y к>k л>l м>m н>n о>o п>p р>r с>[sS] т>t у>[uw] ф>f х>[xh] ц>[cC] ч>C ш>S щ>S ъ>  ы>[Yi] ь>  э>e ю>y?u я>y?a",
  "і>i ї>yi є>y?e ґ>g ғ>g қ>k ң>N ө>o ү>u ұ>u һ>h ә>[ae] ј>y љ>ly њ>ny ћ>C ђ>J џ>J ѓ>J ќ>k ѕ>z ҳ>h ҷ>J ӯ>u ӣ>i ў>w ҡ>k ҙ>z ҫ>s ӧ>o ӱ>u ӑ>a ӗ>e ҕ>g ҥ>n æ>a ӕ>a ə>a чж>J дж>J дз>[zJc] нг>[N]g? ^цз>J",
)

const GREEK = compile(
  "α>a β>[vb] γ>g δ>d ε>e ζ>z η>i θ>t ι>i κ>k λ>l μ>m ν>n ξ>ks ο>o π>p ρ>r σ>[sS] ς>s τ>t υ>[iu] φ>f χ>[xh] ψ>ps ω>o",
  "μπ>b ντ>[dn]d? γκ>g γγ>Ng? τζ>J τσ>[Cc] ου>[uw] ει>i οι>i αι>e αυ>av ευ>ev",
)

const ARABIC = zip(
  "ا آ أ إ ٱ ب پ ت ٹ ث ج چ ح خ د ڈ ذ ر ڑ ز ژ س ش ص ض ط ظ ع غ ف ڤ ق ك ک گ ل م ن ں ه ہ ھ ة و ؤ ۆ ۇ ۋ ى ي ی ې ێ ے ئ ء ە ټ ډ ړ ږ ښ ګ ڼ ۍ څ ځ ڵ ڕ ڭ ۈ ݨ ۀ ۃ",
  "[aeiou]? a [aeou] [ie] a b p t t [ts] [JgZ] [CJ] [hx] [xk] d d [zd] r r z Z s S [sz] [dz] t [zd] [ae]? [gx] [fv] v [kg] k k g l m n n [hae] [hae] h? [ae]? [uowv] [uo] o u [vw] [aie] [iyea] [iyea] e e [eay] [yie]? a? [ae] t d r [gZ] [Sx] g n i [cs] [zJ] l r N u n [ae] [ae]?",
)

/** Arabic has no letters for "ch", "ng" and "ts", so it spells them with two. */
const arabic = (word: string) =>
  word
    .replace(/\p{M}/gu, "")
    .replace(/تش|نغ|نگ|ڭ|./gu, (part) => ({ تش: "C", نغ: "[N]g?", نگ: "[N]g?" })[part] ?? ARABIC.get(part) ?? "")

const HEBREW = zip("אבגדהוזחטיכךלמםנןסעפףצץקרשת", "[aeiou]? [bv] [gJ] d [hae] [vuow] z [hx] t [iye] [kx] [xk] l m m n n s [ae]? [pf] [fp] [cs] [cs] k r [Ss] t")

const ARMENIAN = compile(
  "ա>a բ>[bp] գ>[gk] դ>[dt] ե>e զ>z է>e ը>Y? թ>t ժ>Z ի>i լ>l խ>x ծ>[cz] կ>[kg] հ>h ձ>[zJc] ղ>[glx] ճ>[CJ] մ>m յ>[yh] ն>n շ>S ո>o չ>C պ>[pb] ջ>[JC] ռ>r ս>s վ>[vw] տ>[td] ր>r ց>c ւ>[vw] փ>p ք>k օ>o ֆ>f և>ev ու>u իւ>yu ^ո>vo ^ե>y?e",
)
const GEORGIAN = zip("აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ", "a b g d e [vw] z t i k l m n o p Z r [sS] t u [pf] k g k S C c [zc] c C [xh] J h")


/** Indic scripts are laid out alike, one block of 128 code points each, so one table serves nine of them. "Y?" is the unwritten vowel. */
const INDIC = (() => {
  const consonants = "k k g g N C C J J n t t d d n t t d d n n p [pf] b [bv] m y r r l l l [vwb] S [Ss] s h".split(" ")
  const signs: Record<number, string> = { 1: "n?", 2: "[nmN]", 3: "h?", 0x70: "[nmN]", 0x71: "" }
  const independent = "a a i i u u ri li e e e ay o o o aw".split(" ")
  const dependent = "a i i u u ri ri e e e ay o o o aw".split(" ")
  return (offset: number, block: number) => {
    const tamil = block === 0x0b80
    if (offset >= 0x15 && offset <= 0x39) {
      const sound = consonants[offset - 0x15]
      if (tamil) return { C: "[sCJ]", k: "[kg]", t: "[td]", p: "[pbf]" }[sound] ?? sound
      if (block === 0x0980 && offset === 0x2f) return "[Jyz]"
      return sound === "J" ? "[Jz]" : sound
    }
    if (offset >= 0x05 && offset <= 0x14) return independent[offset - 0x05]
    if (offset >= 0x3e && offset <= 0x4c) return dependent[offset - 0x3e]
    if (block === 0x0d00 && offset >= 0x7a) return "n n r l l k".split(" ")[offset - 0x7a]
    if (block === 0x0980 && offset === 0x4e) return "t"
    return signs[offset] ?? ""
  }
})()
const isIndicConsonant = (code: number) => code >= 0x0900 && code < 0x0d80 && (code & 0x7f) >= 0x15 && (code & 0x7f) <= 0x39
const INDIC_NUKTA = new Map([["ज़", "z"], ["फ़", "f"], ["ड़", "r"], ["ढ़", "r"], ["ড়", "r"], ["য়", "y"], ["ਜ਼", "z"], ["ਫ਼", "f"], ["ਸ਼", "S"], ["ଡ଼", "r"]].map(([letter, sound]) => [letter.normalize("NFC"), sound]))

function indic(text: string) {
  let out = ""
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x0900 || code >= 0x0d80) continue
    const next = text.charCodeAt(i + 1)
    const nukta = (next & 0x7f) === 0x3c && next > 0x0900
    out += (nukta && INDIC_NUKTA.get(text.slice(i, i + 2))) || INDIC(code & 0x7f, code & ~0x7f)
    const after = nukta ? text.charCodeAt(i + 2) : next
    if (nukta) i++
    // A consonant carries a short vowel unless a vowel sign or the "no vowel" sign follows; at the end of a word it is silent.
    const bare = isIndicConsonant(code) && !(after >= 0x0900 && (after & 0x7f) >= 0x3e && (after & 0x7f) <= 0x4d)
    if (bare && after >= 0x0900) out += "[aoe]?"
  }
  return out
}

const SINHALA = zip(
  "අආඇඈඉඊඋඌඍඑඒඓඔඕඖකඛගඝඞඟචඡජඣඤඥටඨඩඪණඬතථදධනඳපඵබභමඹයරලවශෂසහළෆාැෑිීුූෙේෛොෝෞං",
  "a a e e i i u u r e e ay o o aw k k g g N Ng C C J J n n t t d d n nd t t d d n nd p p b b m mb y r l [vw] S S s h l f a e e i i u u e e ay o o aw N",
)

const THAI = zip(
  "กขคฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรฤลวศษสหฬอฮะัาำิีึืุูเแโใไ",
  "k k k k N [JC] C [CSJ] s C y d t t t t n d t t t t n b p p f p f p m [yi] [rl] r [lr] [wuv] s s s [hx]? l [oa]? h a a a am i i [Yu] [Yu] u u e [ea] o ay ay",
)
const thai = (text: string) =>
  [
    ...text
      // Lao mirrors Thai one block higher.
      .replace(/[\u0e80-\u0eff]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x80))
      .replace(/.์/g, "")
      // Leading vowels are written before the consonant they follow.
      .replace(/([เแโใไ])([ก-ฮ])/g, "$2$1"),
  ]
    .map((c) => THAI.get(c) ?? "")
    .join("")

const KHMER = zip("កខគឃងចឆជឈញដឋឌឍណតថទធនបផពភមយរលវសហឡអាិីឹឺុូួើឿៀេែៃោៅំ", "k k k k N C C C C n d t d t n t t t t n [bp] p p p m y r l v s h l a? a e i Y Y o u u a Y i e e ay o aw m")
const MYANMAR = zip("ကခဂဃငစဆဇဈဉညဋဌဍဎဏတထဒဓနပဖဗဘမယရလဝသဟဠအဣဤဥဦဧဩါာိီုူေဲံျြွ", "k k g g N s s z z n n t t d d n t t d d n p p b b m y [yr] l w [ts] h l a i i u u e o a a i i u u e e n [yr]? [yr]? w")
const TIBETAN = zip("ཀཁགངཅཆཇཉཏཐདནཔཕབམཙཚཛཝཞཟའཡརལཤསཧཨིེོུ", "k k g N C C J n t t d n p p b m c c z w S s - y r l S s h a i u e o")
const THAANA = zip("ހށނރބޅކއވމފދތލގޏސޑޒޓޔޕޖޗަާިީުޫެޭޮޯ", "h S n r b l k - v m f d t l g n s d z t y p J C a a i i u u e e o o")
const OL_CHIKI = zip("ᱚᱛᱜᱝᱞᱟᱠᱡᱢᱣᱤᱥᱦᱧᱨᱩᱪᱫᱬᱭᱮᱯᱰᱱᱲᱳᱴᱵᱶᱷ", "a t g N l a k J m w i s h n r u C d n y e p d n r o t b v h?")

const ETHIOPIC = "h l h m s r s S k k k k b v t C h h n n - k k [xk] x w - z Z y d d J g g g t C p c c f p".split(" ")
const ethiopic = (code: number) => {
  const row = ETHIOPIC[(code - 0x1200) >> 3]
  if (row === undefined) return ""
  return (row === "-" ? "" : row) + ["[ae]", "u", "i", "a", "e", "Y?", "o", "wa"][code & 7]
}

const HANGUL = {
  start: "[gk] k n [dt] t [rl] m [bpv] p [sS] s - [Jz] J [Cc] k t [pf] h".split(" "),
  vowel: "a [ea] ya ye [oeua] e y[oeu] ye o wa we we yo u w[oeu] we wi yu Y? i i".split(" "),
  end: "- k k k n n n t [lr] k m l l l p l m p p [st] t [Nn] [td] [tC] k t p -".split(" "),
}
const hangul = (code: number) => {
  const syllable = code - 0xac00
  return [HANGUL.start[Math.floor(syllable / 588)], HANGUL.vowel[Math.floor((syllable % 588) / 28)], HANGUL.end[syllable % 28]].map((s) => (s === "-" ? "" : s)).join("")
}

const KANA = (() => {
  const table = new Map<string, string>()
  const row = (letters: string, sounds: string) => zip(letters, sounds).forEach((sound, letter) => table.set(letter, sound))
  row("アイウエオ", "a [iy] [uw] e o")
  row("カキクケコガギグゲゴ", "ka ki ku? ke ko ga gi gu? ge go")
  row("サシスセソザジズゼゾ", "[st]a Si [st]u? [st]e [st]o za [Jz]i zu? ze zo")
  row("タチツテトダヂヅデド", "ta [Ct]i [ct]u? te to? da [Jd]i zu? de do?")
  row("ナニヌネノハヒフヘホ", "na ni nu ne no [hx]a [hx]i [fh]u? [hx]e [hx]o")
  row("バビブベボパピプペポ", "[bv]a [bv]i [bv]u? [bv]e [bv]o pa pi pu? pe po")
  row("マミムメモヤユヨワヲンヴ", "ma mi mu? me mo ya yu yo wa o [nNm] vu?")
  row("ラリルレロ", "[rl]a [rl]i [rl]u? [rl]e [rl]o")
  return table
})()
const SMALL: Record<string, string> = { ァ: "a", ィ: "i", ゥ: "u", ェ: "e", ォ: "o", ャ: "ya", ュ: "yu", ョ: "yo", ヮ: "wa" }
function kana(text: string) {
  let out = ""
  for (const letter of text.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))) {
    // A small vowel replaces the vowel of the syllable before it: フ + ァ is "fa", シ + ャ is "Sa".
    if (SMALL[letter]) {
      const stem = out.replace(/[aiueo]\??$/, "")
      out = stem + (/([SCJ]|\[[^\]]*[SCJ][^\]]*\])$/.test(stem) ? SMALL[letter].replace("y", "") : SMALL[letter])
    } else out += KANA.get(letter) ?? ""
  }
  return out
}

const TABLES: [RegExp, Map<string, string>][] = [
  [/[\u0590-\u05ff]/, HEBREW],
  [/[\u0d80-\u0dff]/, SINHALA],
  [/[\u1780-\u17ff]/, KHMER],
  [/[\u1000-\u109f]/, MYANMAR],
  [/[\u0f00-\u0fff]/, TIBETAN],
  [/[\u0780-\u07bf]/, THAANA],
  [/[\u1c50-\u1c7f]/, OL_CHIKI],
]

/** Mandarin syllables that stand for a lone consonant when a foreign name is written in Han characters: 斯 "si" is usually just s. */
const LIGHT = new Set("si te ke de fu mu er pu bu ge zi ci le shi".split(" "))
const MANDARIN = compile(
  "b>[bp] p>p m>m f>[fvp] d>[dt] t>t n>n l>[lr] g>[gk] k>k h>[xhfg] j>[JgkZz] q>[Cck] x>[Sshk] zh>[Jzc] ch>C sh>[Ss] r>[Zrl] z>[zcs] c>c s>[sS] y>y? w>[wvu] ng>[Nn] a>a e>[ea] i>i o>[ou] u>[uow] v>u",
)
/** What a pinyin syllable sounds like, allowing for foreign names squeezed into Mandarin. */
export function mandarin(syllable: string) {
  if (syllable === "er") return "[ea]?[rl]"
  const heard = MANDARIN(syllable)
  return LIGHT.has(syllable) ? `${heard}?` : heard
}

/** What a word in a non-Latin script sounds like, or undefined if the script is unknown. `pinyin` reads Han characters. */
export function sound(word: string, pinyin: (han: string) => string): string | undefined {
  if (/\p{Script=Cyrillic}/u.test(word)) return CYRILLIC(word)
  if (/\p{Script=Greek}/u.test(word)) return GREEK(word.normalize("NFD").replace(/\p{M}/gu, ""))
  if (/\p{Script=Armenian}/u.test(word)) return ARMENIAN(word)
  if (/[\u0600-\u06ff\u0750-\u077f]/.test(word)) return arabic(word)
  if (/[\u0900-\u0d7f]/.test(word)) return indic(word.normalize("NFC"))
  if (/[\u0e00-\u0eff]/.test(word)) return thai(word)
  if (/[\u1200-\u135f]/.test(word)) return [...word].map((c) => ethiopic(c.charCodeAt(0))).join("")
  if (/[\uac00-\ud7a3]/.test(word)) return [...word].map((c) => (/[\uac00-\ud7a3]/.test(c) ? hangul(c.charCodeAt(0)) : "")).join("")
  if (/[\u3040-\u30ff]/.test(word) && !/\p{Script=Han}/u.test(word)) return kana(word)
  if (/\p{Script=Han}/u.test(word)) return [...word].map((c) => (/\p{Script=Han}/u.test(c) ? pinyin(c) : kana(c))).join("")
  // Georgian adds "i" to names that end in a consonant.
  if (/[\u10d0-\u10ff]/.test(word)) return [...word].map((c) => GEORGIAN.get(c) ?? "").join("").replace(/i$/, "i?")
  for (const [range, table] of TABLES) if (range.test(word)) return [...word].map((c) => table.get(c) ?? "").join("")
}
