import { CHANCE, hash } from "./hash.ts"
import { COMMON, GIVEN, USUAL, WORDS } from "./made/words.ts"

/** `to`: comes before a place. `kind`: a word for a kind of place. `title`: beside a person. `firm`: after a company. `after`: right after a place. */
type Kind = "to" | "kind" | "title" | "firm" | "after" | "surname"
type Words = { has(word: string): boolean }
export type Lists = Record<Kind | "common" | "given" | "usual", Words>

const written = new Map<string, Map<string, Set<string>>>()
for (const line of WORDS.split("\n")) {
  const [language, kind, ...words] = line.split(" ")
  if (!written.has(language)) written.set(language, new Map())
  written.get(language)!.set(kind, new Set(words))
}
const LANGUAGES = [...written.keys()]

/** The longer lists are hashes: sorted, as gaps in two halves, and each with the languages that have the word. */
function unpack([low, high, masks, table]: string[], chance: number) {
  const [lows, highs, of] = [low, high, masks].map((text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)))
  const sets = table.split(" ").map((mask) => parseInt(mask, 36))
  const known = new Map<number, number>()
  for (let i = 0, value = 0; i < lows.length; i++) known.set((value += lows[i] + 256 * highs[i]), sets[of[i]])
  const masksOf = (word: string) => known.get(Math.floor((hash(word) / 2 ** 32) * lows.length * chance)) ?? 0
  return { of: (language: number): Words => ({ has: (word) => (masksOf(word) & (1 << language)) !== 0 }), any: { has: (word: string) => masksOf(word) !== 0 } }
}
const [common, given, usual] = [unpack(COMMON, CHANCE.common), unpack(GIVEN, CHANCE.given), unpack(USUAL, CHANCE.usual)]
const none = new Set<string>()

/** The word lists of each language, and the two that also count in a text whose language isn't clear. */
export const LISTS = new Map(LANGUAGES.map((language, i): [string, Lists] => {
  const kinds = written.get(language)!
  const plainly = (kind: Kind) => kinds.get(kind) ?? none
  return [language, { to: plainly("to"), kind: plainly("kind"), title: plainly("title"), firm: plainly("firm"), after: plainly("after"), surname: plainly("surname"), common: common.of(i), given: given.of(i), usual: usual.of(i) }]
}))
export const ALL = { common: common.any, given: given.any }

/** Where each language is at home, which makes a small town there a little likelier. */
const HOMES: Record<string, string> = {
  en: "US GB CA AU IE NZ ZA", es: "ES MX AR CO PE CL VE EC GT CU BO DO HN PY SV NI CR PA UY PR", fr: "FR BE CH CA LU MC SN CI", de: "DE AT CH LI LU", it: "IT CH SM", pt: "BR PT AO MZ",
  nl: "NL BE SR", pl: "PL", tr: "TR CY", ru: "RU BY KZ KG UA", ja: "JP", zh: "CN TW HK MO SG", ar: "EG SA IQ SY JO MA DZ TN LY SD YE AE KW QA BH OM LB PS",
  sv: "SE FI", da: "DK", nb: "NO", fi: "FI", cs: "CZ", hu: "HU", ro: "RO MD", uk: "UA", el: "GR CY", id: "ID", vi: "VN", ko: "KR KP", hi: "IN", he: "IL",
}
export const isHome = (language: string, country: string) => HOMES[language]?.includes(country) ?? false
