import { typo } from "../../../bench/noise.ts"
import { phrases } from "../src/everyday.ts"
import * as L from "./lists.ts"

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "azertyuiop", "йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю", "ضصثقفغعهخح", "شسيبلاتنمك"]
const HELD = "abcdefghijklmnopqrstuvwxyzабвгдежзиклмнопрстуабвあいうえおかさたなはまアイウ哈啊一二三ㅋㅎㅁㄴㅇㄹابتثج"
/** Everyday words and answers people give instead of a place. The judge learns from them how a search that names nothing looks; none are shipped. */
const WORDS = `hello please thanks customer office house garden kitchen computer telephone meeting invoice payment order delivery account number name surname address street question answer
 yes maybe later tomorrow yesterday today monday friday january december morning evening always never sometimes nothing everything something someone everybody anywhere elsewhere here there
 business company marketing manager engineer teacher student doctor director software website internet mobile desktop laptop keyboard window button picture music movie football
 red green yellow orange purple black white big small long short good bad happy angry tired hungry thirsty cheap expensive beautiful different important possible necessary available
 bonjour merci demain aujourd'hui maison voiture travail bureau client facture inconnu aucun rien ailleurs guten danke bitte morgen heute haus arbeit kunde rechnung unbekannt keine nichts
 gracias manana trabajo oficina cliente factura desconocido ninguno nada coche
 everywhere worldwide global remote online international abroad virtual various multiple several other others unspecified missing empty blank private confidential anonymous hidden pending tbc test testing sample example demo dummy default untitled temp
 not applicable available provided given specified sure know idea same above below see note asked refused prefer say home work school travelling travel moving nomad earth world planet moon internet cloud zoom call email
 the a an of and or my your our his her their is are was i you we they it this that with without for from to at on in
 partout distance domicile monde überall weltweit zuhause ortsunabhängig ohne angabe remoto casa mundo varios sin especificar ovunque remoto mondo vari sem informação qualquer lugar grazie domani lavoro ufficio cliente fattura sconosciuto nessuno niente obrigado trabalho escritorio desconhecido nenhum`.split(/\s+/).filter(Boolean)
const FLOORS = "floor room suite apartment apt unit building block level stairs door entrance desk etage piano stock planta zimmer wohnung".split(" ")
const MONTHS = "January February March April June July August September October November December Jan Feb Mar Apr Jun Jul Aug Sep Oct Nov Dec Januar mars avril juin luglio agosto enero octubre".split(" ")

/** What a computer already knows how to say in many languages: languages, currencies, months, weekdays and parts of a date. */
const SPOKEN = "en fr de es it pt nl pl ru uk tr ar fa zh ja ko hi bn th sv da fi cs hu ro bg el he id vi".split(" ").flatMap((locale) => {
  const names = (type: Intl.DisplayNamesType, codes: string) => codes.split(" ").map((code) => new Intl.DisplayNames(locale, { type }).of(code)!)
  const days = Array.from({ length: 12 }, (_, i) => new Date(2024, i, i + 1)).flatMap((date) => [new Intl.DateTimeFormat(locale, { month: "long" }).format(date), new Intl.DateTimeFormat(locale, { weekday: "long" }).format(date)])
  const ago = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
  const units = ["kilometer", "hour", "kilogram", "percent"].map((unit) => new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).formatToParts(5).filter((part) => part.type === "unit").map((part) => part.value).join(" "))
  return [...units, ...names("language", "en fr de es it pt nl pl ru tr ar zh ja ko hi la el"), ...names("currency", "EUR USD GBP JPY CHF PLN INR CNY"), ...names("dateTimeField", "year month day hour minute weekOfYear weekday dayPeriod timeZoneName"), ...days, ...[-1, 0, 1].flatMap((n) => [ago.format(n, "day"), ago.format(n, "year")])]
})

const PHRASES = phrases()

/** Text of the kinds that end up in address fields without naming a place. */
export function nonsense(count: number, next: () => number): string[] {
  const pick = <T>(items: ArrayLike<T>) => items[Math.floor(next() * items.length)]
  const times = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  const repeat = (n: number, make: () => string) => Array.from({ length: n }, make).join("")
  const digit = () => String(Math.floor(next() * 10))
  const letter = () => String.fromCharCode(97 + Math.floor(next() * 26))
  /** Fingers running along a row of keys, or drumming on a few of them. */
  const mash = () => {
    const row = pick(next() < 0.7 ? ROWS.slice(0, 3) : ROWS.slice(3))
    if (next() < 0.5) {
      const at = Math.floor(next() * (row.length - 3))
      const run = row.slice(at, at + times(3, 6))
      return next() < 0.3 ? run + run : next() < 0.3 ? [...run].reverse().join("") : run
    }
    return repeat(times(4, 10), () => pick(row))
  }
  const word = () => (next() < 0.85 ? pick(WORDS) : typo(pick(WORDS.filter((w) => w.length > 5)), next))
  const ordinal = () => { const n = times(1, 30); return n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th") }
  const kinds: (() => string)[] = [
    () => `${pick(["$", "€", "£", "¥", "CHF ", "USD "])}${times(1, 5000)}${pick(["", ".00", ".99", ",50", "k"])}`, () => `${times(1, 900)} ${pick(["eur", "euros", "usd", "dollars", "zł", "kr", "kg", "km", "m2", "pcs", "%"])}`,
    () => `${ordinal()} ${pick(FLOORS)}`, () => `${pick(FLOORS)} ${times(1, 40)}${pick(["", "a", "B"])}`, () => `${pick(FLOORS)} ${times(1, 9)}, ${pick(FLOORS)} ${times(1, 400)}`,
    () => `${times(1, 12)}${pick([":00", ":30", ":15"])}${pick(["", " am", " pm", "h"])}`, () => `20${repeat(2, digit)}-${repeat(2, digit)}-${repeat(2, digit)}`, () => `${pick(MONTHS)} ${times(1, 31)}, 20${repeat(2, digit)}`, () => `${pick(MONTHS)} 20${repeat(2, digit)}`,
    () => `#${repeat(times(3, 8), digit)}`, () => `${word()}_${word()}`, () => `<${pick(["div", "p", "br", "span", "b"])}>${pick(["", word()])}</${pick(["div", "p", "span", "b"])}>`, () => `{"${word()}": ${pick(["null", "0", `"${word()}"`])}}`, () => `${word()}(${pick(["", word()])});`, () => `@${word()}${repeat(times(0, 3), digit)}`, () => `{{${word()}}}`, () => `[${word()}]`,
    () => `${word()} ${pick(["Inc.", "Ltd", "GmbH", "LLC", "S.A.", "Pro", "Plus", "Max", "v2", "3000"])}`,
    mash, mash, () => `${mash()} ${mash()}`,
    () => letter().repeat(times(1, 6)), () => pick(HELD).repeat(times(2, 8)), () => repeat(times(4, 10), letter), () => repeat(times(1, 3), letter), () => `${letter()}/${letter()}`,
    () => repeat(times(1, 10), digit), () => `+${repeat(2, digit)} ${repeat(3, digit)} ${repeat(times(4, 7), digit)}`, () => `${repeat(2, digit)}/${repeat(2, digit)}/20${repeat(2, digit)}`,
    () => `${letter().toUpperCase()}${letter().toUpperCase()}-${repeat(times(3, 6), digit)}`,
    () => `${word()}${next() < 0.5 ? "." + word() : repeat(2, digit)}@${word()}.${pick(["com", "org", "net", "de", "fr"])}`, () => `www.${word()}.${pick(["com", "org", "net", "de"])}`, () => `https://${word()}.com/${word()}`,
    ...Array.from({ length: 12 }, () => () => pick(PHRASES)), ...Array.from({ length: 4 }, () => () => `${pick(PHRASES)}${pick([" ", " / ", ", ", " - ", " or ", " & "])}${pick(PHRASES)}`), () => `${pick(PHRASES)} ${times(1, 500)}`, () => `${pick(PHRASES)} ${word()}`, () => `${word()} ${pick(PHRASES)}`, () => `${pick(PHRASES)}: ${word()}`, () => typo(pick(PHRASES.filter((p) => p.length > 5)), next),
    word, word, word, word, () => pick(SPOKEN), () => pick(SPOKEN), () => pick(SPOKEN), () => `${pick(SPOKEN)} ${pick(SPOKEN)}`, () => `${word()} ${word()}`, () => `${word()} ${word()}`, () => `${word()} ${word()} ${word()}`, () => `${word()} ${word()} ${word()} ${word()}`,
    () => repeat(times(1, 5), () => pick(["-", ".", "?", "_", "*", "#", "/"])),
    ...Array.from({ length: 4 }, () => () => `${pick(L.FIRST)}${next() < 0.1 ? ` ${letter().toUpperCase()}.` : ""} ${pick(L.LAST)}`), () => `${pick(["Mr", "Mrs", "Ms", "Dr", "Prof.", "Mme", "Herr", "Sr."])} ${pick(L.LAST)}`, () => pick(L.FIRST),
    ...[L.JOBS, L.FOODS, L.TITLES, L.SCIENCE, L.SPAM, L.SCHOOLS].map((list) => () => pick(list)), ...Array.from({ length: 12 }, () => () => pick(PHRASES)),
    () => `${pick(PHRASES)} ${pick(["and", "with", "of the", "for the"])} ${pick(PHRASES)}`, () => `the ${word()}`, () => `${pick(L.JOBS)} at ${word()} ${pick(["Inc.", "Ltd", "GmbH", ""])}`.trim(),
    ...Array.from({ length: 3 }, () => () => `${pick(L.SUBJECTS)} ${pick(L.VERBS)} ${pick(L.ACTIONS)}${pick(["", ".", "!", " tomorrow", " next week"])}`),
  ]
  return Array.from({ length: count }, () => { const text = pick(kinds)(); const style = next(); return style < 0.15 ? text.toUpperCase() : style < 0.3 ? text[0].toUpperCase() + text.slice(1) : text })
}
