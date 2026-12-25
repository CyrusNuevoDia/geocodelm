import { tune } from "./tune.ts"

/** Words that say what kind of place it is, which gazetteers add or leave out freely. */
const LAST = new Set(
  (
    "zhen xiang si shi shih chhi hsien xian chen qu ku gun jiedao city siti syty town village district distrikt township cdp sumu somon cun shehiri shahri sheher kommun kommune municipality " +
    "시 군 구 읍 면 동 сити сіті город район сомон қаласы سيتي سیتی سٹی سٽي شهر شہر شەھىرى مدينة ناحيه सिटी शहर সিটি শহর నగరం நகரம் קיטי סיטי სიტი ქალაქი Սիթի քաղաք σίτι ซิตี ซิตี้"
  )
    .toLowerCase()
    .split(" "),
)
const FIRST = new Set(
  (
    "amphoe ban muang mueang gmina city kota khirbat phumi comuna vila ciudad lungsod opstina opština gorod grad byen thanh stadt stad ville commune al el ar as ash at ad az an " +
    "город місто горад град мэрия ґміна гміна г مدينة شهر شهرستان ضلع สถานี อำเภอ เมือง नगर аль эль ал ел"
  ).split(" "),
)
/** Endings written without a space before them, and the Arabic article. */
const JOINED = /(?<=..)(?:特別市|特别市|直辖市|直轄市|広域市|廣域市|广域市|街道|[市县縣区區镇鎮乡鄉村町鄕巿]|し|특별시|광역시|시|군|မြို့)$|^ال(?=...)/u

export type Wording = { words: string[]; toll: number }

/** The words as given, then with words left out: a generic one if there is one, else the first or last at a higher toll. */
export function wordings(words: string[]): Wording[] {
  const given = { words, toll: 0 }
  const generic = (kept: string[]) => [given, { words: kept, toll: tune("generic", 0) }]
  const last = words.at(-1) ?? ""
  if (words.length > 2 && words.at(-2) === "jie" && last === "dao") return generic(words.slice(0, -2))
  if (JOINED.test(last)) return generic([...words.slice(0, -1), last.replace(JOINED, "")])
  if (words.length < 2) return [given]
  if (LAST.has(last)) return generic(words.slice(0, -1))
  if (FIRST.has(words[0])) return generic(words.slice(1))
  const toll = tune("partial", 99)
  return toll > 20 ? [given] : [given, { words: words.slice(0, -1), toll }, { words: words.slice(1), toll }]
}

const TAIL = / (?:city|town|township|municipality|village|poblacion)$|[ -](?:de|del|da|do|dos|di|della|am|an|im|in|bei|ob|sur|sous|les|lès|en|upon|on|under|near|by|nad|pod|y|e|and|aan|op|den|ved|na|vaijnāth)[ -].*$| ?[(/,].*$/
const HEAD = /^(?:al|ar|as|ash|at|ad|az|an|ath|adh|el|ciudad|villa|kota|thành phố|thị trấn|thị xã|khu|city of|saint|sankt|bad|gorod|heroica|greater|new|old|west|east|north|south)[ -](?=...)/

/** A shorter name that people also use, such as "Quezon" for "Quezon City", or undefined. Expects lower case. */
export function shortened(name: string) {
  const short = name.replace(TAIL, "")
  if (short !== name && short.length > 2) return short
  const bare = name.replace(HEAD, "")
  return bare === name ? undefined : bare
}

/** Scripts lean towards places where they are written. */
const HOMES: [RegExp, countries: string, nats: number][] = [
  [/\p{Script=Han}/u, "CN TW HK MO JP SG", 1],
  [/[\p{Script=Katakana}\p{Script=Hiragana}]/u, "JP", 0.5],
  [/\p{Script=Hangul}/u, "KR KP", 2],
  [/\p{Script=Cyrillic}/u, "RU UA BY KZ KG BG RS MK MN TJ", 0.7],
  [/\p{Script=Arabic}/u, "IR IQ SA EG PK AF AE SY JO MA DZ TN LY YE OM KW QA BH LB PS SD", 0.7],
  [/\p{Script=Hebrew}/u, "IL PS", 2.4],
  [/\p{Script=Greek}/u, "GR CY", 3.5],
  [/\p{Script=Armenian}/u, "AM", 3.4],
  [/\p{Script=Georgian}/u, "GE", 2.4],
  [/\p{Script=Thai}/u, "TH", 2.9],
  [/\p{Script=Ethiopic}/u, "ET ER", 1.3],
  [/\p{Script=Devanagari}/u, "IN NP", 1],
  [/\p{Script=Bengali}/u, "BD IN", 1],
  [/\p{Script=Tamil}/u, "LK IN SG MY", 1.4],
  [/[\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Oriya}]/u, "IN", 1],
  [/\p{Script=Myanmar}/u, "MM", 3],
  [/\p{Script=Khmer}/u, "KH", 3],
  [/\p{Script=Lao}/u, "LA", 3],
  [/\p{Script=Sinhala}/u, "LK", 3],
  [/(?:^|[ -])(?:zhen|xiang|shi|shih|chhi|hsien|xian|qu|jiedao)$|jie dao$/, "CN TW", 2],
]
export function home(text: string): { countries: Set<string>; nats: number } | undefined {
  const found = HOMES.find(([script]) => script.test(text))
  return found && { countries: new Set(found[1].split(" ")), nats: found[2] * tune("home", 1) }
}
