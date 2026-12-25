// What in a search names its country: the country itself, one of its states at the end, or the name of a large city. The router reads letters and
// is sometimes sure of the wrong country ("Warsaw, Ontario", "San Francisco"), so a country named this way is always asked.
const REGIONS: Record<string, string> = {
  US: "us,u s a,america,alabama,alaska,arizona,arkansas,california,colorado,connecticut,delaware,florida,hawaii,idaho,illinois,indiana,iowa,kansas,kentucky,louisiana,maine,maryland,massachusetts,michigan,minnesota,mississippi,missouri,montana,nebraska,nevada,new hampshire,new jersey,new mexico,new york,north carolina,north dakota,ohio,oklahoma,oregon,pennsylvania,rhode island,south carolina,south dakota,tennessee,texas,utah,vermont,virginia,washington,west virginia,wisconsin,wyoming",
  CA: "ontario,quebec,british columbia,alberta,manitoba,saskatchewan,nova scotia,new brunswick,newfoundland,newfoundland and labrador,prince edward island,yukon,nunavut,northwest territories",
  AU: "new south wales,queensland,victoria,tasmania,south australia,western australia,northern territory,australian capital territory",
  GB: "u k,great britain,northern ireland",
}
/** Written in capitals, or in a search without any. */
const SHORT: Record<string, string> = {
  US: "al,ak,az,ar,ca,co,ct,de,dc,fl,ga,hi,id,il,in,ia,ks,ky,la,me,md,ma,mi,mn,ms,mo,mt,ne,nv,nh,nj,nm,ny,nc,nd,oh,ok,or,pa,ri,sc,sd,tn,tx,ut,vt,va,wa,wv,wi,wy",
  CA: "on,qc,bc,ab,mb,sk,ns,nb,nl,pe,pei,yt,nu,nt",
  AU: "nsw,qld,vic,tas,sa,wa,nt,act",
}
export const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

const table = (lists: Record<string, string>) => {
  const out = new Map<string, string[]>()
  for (const [country, list] of Object.entries(lists)) for (const name of list.split(",")) out.set(name, [...(out.get(name) ?? []), country])
  return out
}
const LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "nl", "pl", "ru", "tr", "ar", "zh", "ja", "ko"]
/** Read only for a search in that script, because every language takes a millisecond or two. */
const MORE_LANGUAGES: [RegExp, string][] = [
  [/\p{Script=Latin}/u, "sv da nb fi cs hu ro id vi hr sk lt sl et lv sq ms fil ca sw uz az is eu gl af"],
  [/\p{Script=Cyrillic}/u, "uk bg sr mk kk mn be ky"],
  [/\p{Script=Arabic}/u, "fa ur"],
  [/\p{Script=Han}/u, "zh-Hant"],
  [/\p{Script=Devanagari}/u, "hi mr ne"],
  [/\p{Script=Bengali}/u, "bn"],
  ...["Greek el", "Hebrew he", "Thai th", "Tamil ta", "Telugu te", "Gujarati gu", "Kannada kn", "Malayalam ml", "Gurmukhi pa", "Sinhala si", "Khmer km", "Lao lo", "Myanmar my", "Georgian ka", "Armenian hy", "Ethiopic am"].map((l): [RegExp, string] => [new RegExp(`\\p{Script=${l.split(" ")[0]}}`, "u"), l.split(" ")[1]]),
]
const NOT_COUNTRIES = ["EU", "UN", "EZ", "QO", "XA", "XB", "ZZ", "UK", "AN", "CS"]
type Names = { countries: Map<string, string>; /** With their accents, small letters. */ exact: Map<string, string>; english: Map<string, string>; regions: Map<string, string[]>; short: Map<string, string[]>; read: Set<string> }
let names: Names | undefined
/** Every runtime brings the names of countries in many languages, so they cost no download. */
function namesOf(text: string): Names {
  if (!names) {
    const said = new Intl.DisplayNames("en", { type: "region", fallback: "none" }), english = new Map<string, string>()
    for (let i = 0; i < 676; i++) {
      const code = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)), name = NOT_COUNTRIES.includes(code) ? undefined : said.of(code)
      if (name) english.set(code, name)
    }
    // The packs don't know these by the names that runtimes use.
    for (const [code, name] of [["MM", "Myanmar"], ["CG", "Republic of the Congo"], ["CD", "Democratic Republic of the Congo"]]) english.set(code, name)
    names = { countries: new Map(), exact: new Map(), english, regions: table(REGIONS), short: table(SHORT), read: new Set() }
    for (const language of LANGUAGES) read(names, language)
    for (const [name, code] of [...PARTS, ["アメリカ", "US"], ["eeuu", "US"], ["рф", "RU"]]) names.countries.set(plain(name), code)
  }
  for (const [script, languages] of MORE_LANGUAGES) if (script.test(text)) for (const language of languages.split(" ")) read(names, language)
  return names
}
/** The first language with a name keeps it. */
function read({ countries, exact, english, read }: Names, language: string) {
  if (read.has(language)) return
  read.add(language)
  const said = new Intl.DisplayNames(language, { type: "region", fallback: "none" })
  for (const code of english.keys()) {
    const written = said.of(code)?.toLowerCase()
    if (!written) continue
    const name = plain(written)
    if (name && !countries.has(name)) countries.set(name, code)
    if (written !== name && !exact.has(written)) exact.set(written, code)
  }
}
/** Names that the packs know as they are. England isn't the United Kingdom. */
const PARTS = [["usa", "US"], ["uk", "GB"], ["england", "GB"], ["scotland", "GB"], ["wales", "GB"]]

export type Marked = {
  /** How likely each country is at least. */
  named: { country: string; probability: number }[]
  /** The search with the country's name in English, which every pack knows. */
  text: string
  /** The country, when the whole search is one of its states and it has no large city of that name. */
  stateOf?: string
  /** Whether the whole search is a country. */
  isCountry?: boolean
}
const LIKELY = 0.9, POSSIBLE = 0.3

/** What a search says about its country. `cities` gives the countries of the largest cities with a name, see build/cities.ts. */
export function marked(text: string, cities: Map<string, string[]>): Marked {
  const { countries, exact, english, regions, short } = namesOf(text)
  const chances = new Map<string, number>()
  const add = (country: string, chance: number) => chances.set(country, Math.max(chance, chances.get(country) ?? 0))
  const done = (said = text): Marked => ({ named: [...chances].map(([country, probability]) => ({ country, probability })), text: said })

  const whole = plain(text)
  const written = exact.get(text.trim().toLowerCase()), nation = written ?? countries.get(whole), homes = cities.get(whole)
  // Salvador and Franca are large cities, and El Salvador and France in other languages. The city's own name wins over a foreign one, but "França" is France.
  if (nation && (!homes || written || plain(english.get(nation)!) === whole)) {
    add(nation, LIKELY)
    return { ...done(PARTS.some(([name]) => name === whole) ? text : english.get(nation)), isCountry: true }
  }
  const [stateOf] = regions.get(whole) ?? []
  if (stateOf && !homes?.includes(stateOf)) return { ...done(), stateOf }
  if (homes) for (const country of homes) add(country, homes.length > 1 ? LIKELY / 2 : LIKELY)

  // Nine digits in this form are only written in the USA.
  if (/(^|\s)\d{5}-\d{4}$/.test(text.trim()) || /\bzip\b/i.test(text)) add("US", POSSIBLE)
  const code = /(^|[\s,])\d[\d-]{3,}\s*$/.exec(text)
  const rest = code ? text.slice(0, code.index) : text
  const comma = Math.max(rest.lastIndexOf(","), rest.lastIndexOf("، "), rest.lastIndexOf("，"))
  const behind = comma > 0 ? plain(rest.slice(comma + 1)) : ""
  const land = countries.get(behind)
  // "Tbilisi, Georgia" and "Atlanta, Georgia".
  if (land) add(land, regions.has(behind) ? POSSIBLE : LIKELY)
  const words = plain(rest).split(" ")
  for (let n = Math.min(4, words.length); n; n--) {
    const end = words.slice(-n).join(" ")
    if (countries.has(end)) add(countries.get(end)!, POSSIBLE)
    for (const country of regions.get(end) ?? []) add(country, POSSIBLE)
  }
  const last = /(?:^|[\s,(])(\p{L}{2,3})[.)]?\s*$/u.exec(rest)?.[1]
  if (last && (words.length > 1 || code) && (last === last.toUpperCase() || text === text.toLowerCase())) {
    // Half of these are words or countries too, so the states of the USA count only beside a postcode. The router knows them well otherwise.
    for (const country of short.get(last.toLowerCase()) ?? []) if (country !== "US" || /\d{5}/.test(text)) add(country, POSSIBLE)
  }
  return done(land && !regions.has(behind) && !["GB", "US"].includes(land) ? `${rest.slice(0, comma)}, ${english.get(land)}${code ? text.slice(code.index) : ""}` : text)
}

/** Reads what build/cities.ts wrote: a line a country, its code and then the names. */
export function openCities(bytes: ArrayBuffer) {
  const out = new Map<string, string[]>()
  for (const line of new TextDecoder().decode(bytes).split("\n")) for (const name of line.slice(3).split(",")) out.set(name, [...(out.get(name) ?? []), line.slice(0, 2)])
  return out
}
