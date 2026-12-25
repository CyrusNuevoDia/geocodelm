// Which of a settlement's other names are in its own country's script. GeoNames lists them without saying the language.
//
// A country's scripts are those of the languages in countryInfo.txt. Inside a script, a name is taken for foreign when it has
// a letter that none of the country's languages uses: й in Serbia, a simplified character in Taiwan, ک in Egypt.
// A foreign spelling made only of shared letters gets through.
import { readFileSync } from "node:fs"

/** Languages in countryInfo.txt that would let in foreign names: Russian where no other language is Cyrillic, Avar in Turkey, Cantonese in China. */
const NOT_OWN = new Set(["ru AZ", "ru EE", "ru GE", "ru LT", "ru LV", "ru MD", "ru SJ", "ru TM", "av TR", "yue CN"])

const RUSSIAN = "абвгдеёжзийклмнопрстуфхцчшщъыьэюя"
const ARABIC = "ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىيـ"
const PERSIAN = `${ARABIC}پچژگکیۀ`
const ALPHABETS: Record<string, string> = {
  ru: RUSSIAN, tt: `${RUSSIAN}әөүҗңһ`, ba: `${RUSSIAN}әөүңһғҙҡҫ`, cv: `${RUSSIAN}ӑӗҫӳ`, sah: `${RUSSIAN}ҕҥөүһ`,
  uk: "абвгґдеєжзиіїйклмнопрстуфхцчшщьюяʼ", be: "абвгдеёжзійклмнопрстуўфхцчшыьэюяʼ", bg: "абвгдежзийклмнопрстуфхцчшщъьюя",
  mk: "абвгдѓежзѕијклљмнњопрстќуфхцчџш", sr: "абвгдђежзијклљмнњопрстћуфхцчџш",
  kk: `${RUSSIAN}әғқңөұүһі`, ky: `${RUSSIAN}ңөү`, tg: `${RUSSIAN}ғӣқӯҳҷ`, mn: `${RUSSIAN}өү`,
  ar: ARABIC, fa: PERSIAN, ur: `${PERSIAN}ٹڈڑںہھےۂۓۃ`, ps: `${PERSIAN}ټځڅډړږښګڼۍې`, ug: `${ARABIC}ەپچژگڭھۇۆۈۋې`, ku: `${PERSIAN}ڕڤڵەۆێھ`,
}
const SCRIPTS: Record<string, RegExp> = Object.fromEntries(
  ["Grek", "Hebr", "Armn", "Geor", "Thai", "Laoo", "Khmr", "Mymr", "Deva", "Beng", "Guru", "Gujr", "Orya", "Taml", "Telu", "Knda", "Mlym", "Sinh", "Tibt", "Ethi", "Thaa"].map((s) => [s, new RegExp(`^\\p{Script=${s}}$`, "u")]),
)

/** The Han characters that a two-byte encoding made for one country has. */
function charset(encoding: string, from: number, to: number, first = 0x40) {
  const out = new Set<string>()
  const decoder = new TextDecoder(encoding)
  for (let a = from; a <= to; a++) for (let b = first; b < 0xff; b++) for (const c of decoder.decode(Uint8Array.of(a, b))) if (/\p{Script=Han}/u.test(c)) out.add(c)
  return out
}
const simplified = charset("gbk", 0xb0, 0xf7, 0xa1) // GB 2312
const traditional = charset("big5", 0xa4, 0xf9)
const japanese = charset("shift_jis", 0x88, 0xea)
const isHan = (c: string) => /^\p{Script=Han}$/u.test(c)
// Rare characters that neither set has are common in Chinese village names, so they count as local.
const inChina = (c: string) => isHan(c) && (simplified.has(c) || !traditional.has(c))
const inTaiwan = (c: string) => isHan(c) && (traditional.has(c) || !simplified.has(c))
const inJapan = (c: string) => japanese.has(c) || /^[\p{Script=Hiragana}\p{Script=Katakana}ー々]$/u.test(c)

type Test = (letter: string) => boolean
const own = new Map<string, Test[]>()
const chinese = new Set<string>()
export const continents = new Map<string, string>()
for (const line of readFileSync(new URL("../../data/geonames/countryInfo.txt", import.meta.url), "utf8").split("\n")) {
  if (!line || line.startsWith("#")) continue
  const c = line.split("\t")
  continents.set(c[0], c[8])
  const tests = c[15].split(",").flatMap((tag): Test[] => {
    const language = tag.split("-")[0]
    if (!tag || NOT_OWN.has(`${language} ${c[0]}`)) return []
    const script = new Intl.Locale(tag).maximize().script ?? ""
    if (script === "Hans" || script === "Hant") {
      chinese.add(c[0])
      return [/^(TW|HK|MO)$/.test(c[0]) ? inTaiwan : inChina]
    }
    if (script === "Jpan") return [inJapan]
    if (script === "Kore") return [(l) => /^\p{Script=Hangul}$/u.test(l)]
    // Kurdish is written in Arabic letters in Iraq and Iran only.
    if (ALPHABETS[language] && (language !== "ku" || /^(IQ|IR)$/.test(c[0]))) return [(l) => ALPHABETS[language].includes(l)]
    return SCRIPTS[script] ? [(l) => SCRIPTS[script].test(l)] : []
  })
  if (tests.length) own.set(c[0], tests)
}

/** The names in the country's own script, from GeoNames' comma-separated column of other names. */
export function localNames(country: string, others: string): string[] {
  const tests = own.get(country)
  if (!tests || /^[\x00-\x7f]*$/.test(others)) return []
  const passing = (tests: Test[]) =>
    others.split(",").filter((name) => {
      const letters = name.normalize("NFKC").toLowerCase().match(/\p{L}/gu)
      return letters && tests.some((test) => letters.every(test))
    })
  const names = passing(tests)
  // 甪直 in China and 灣子内 in Taiwan have characters that only the other side's set has, and are right all the same.
  return names.length || !chinese.has(country) ? names : passing([isHan])
}
