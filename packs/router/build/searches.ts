// node --max-old-space-size=9500 packs/router/build/searches.ts <shard> <of> <count> <known> [seed] [folder]
// Writes searches the way people type them, each with its country, for train.py and for fitting the weights:
//   data/packs/router/<folder>/<shard>.{bin,len,lab}  hashed features, how many each search has, and the country (0 for text that's no place)
//   data/packs/router/fit-<folder>/<shard>.tsv              the text of the first 6,000: country, form, search
// Bare names may come from any place. Everything longer uses places that aren't in packs/test/rows.ts.
import { createReadStream, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { random, typo } from "../../../bench/noise.ts"
import { placeOf, rows } from "../../test/rows.ts"
import { features, fold, openKnown } from "../src/text.ts"
import { CODE_FORMS, maker } from "./numbers.ts"
import { AREA_WORDS, CODES, EVERYDAY, FIRST, LAST, NICKNAMES, PLATES, SHORT, PRODUCTS, SPACES, STREETS } from "./words.ts"

const [shard, of, count, knownFile, seed = "1", folder = `train-${knownFile}`] = process.argv.slice(2)
const OF = +of, S = +shard % OF // each shard reads its own part of the long lists
const next = random(`searches ${seed} ${shard}`)
const chance = (p: number) => next() < p
const pick = <T>(list: ArrayLike<T>): T => list[Math.floor(next() * list.length)]
const D = "data/packs/router"
const { fill, person: newPerson, numbered } = maker(next)

type Place = { name: string; others: string[]; country: string; a1: string; a2: string; people: number; tested: boolean; code?: string; codes?: [string, string, string, string] }
const info = readFileSync("data/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t"))
const countries = info.map((c) => c[0]).sort()
const idOf = new Map(countries.map((c, i) => [c, i + 1]))
const languages = new Map(info.map((c) => [c[0], c[15].split(",").map((l) => l.split("-")[0]).filter((l) => l.length === 2)]))
const tested = new Set(rows.map(placeOf)) // both halves, only to leave them out
const isTested = (lat: number, lng: number) => tested.has(`${lat.toFixed(2)},${lng.toFixed(2)}`)
const lines = (path: string) => createInterface({ input: createReadStream(path) })
// GeoNames writes names spelled out by machine from other scripts in small letters. Hardly anyone types those, so most stay out.
const others = (s: string) => (s ? s.split(",").filter((n) => ((n.length > 1 && !/^https?:|^\w{3,4}$/.test(n)) || /[^\x00-\x7f]/.test(n)) && (!/^[a-z]/.test(n) || next() < 0.1)) : [])

const areas = new Map<string, { names: string[]; level: number; country: string; key: string }>()
const countryNames = new Map<string, string[]>()
for await (const line of lines(`${D}/areas.tsv`)) {
  const [level, country, a1, a2, a3, a4, name, ascii, alt] = line.split("\t")
  if (level.startsWith("PCL")) { if (!countryNames.has(country)) countryNames.set(country, [name, ...others(alt)]); continue }
  const depth = +level[3]
  const key = [country, a1, a2, a3, a4].slice(0, depth + 1).join(".")
  if (!areas.has(key)) areas.set(key, { names: [name, ...others(alt)], level: depth, country, key })
}
for (const line of readFileSync("data/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n")) {
  const [key, name] = line.split("\t")
  const known = areas.get(key)
  if (known) known.names.unshift(name)
}
const byCountry = <T extends { country: string }>(list: T[]) => Map.groupBy(list, (x) => x.country)
const areasOf = byCountry([...areas.values()])

const known: Place[] = [], villages: Place[] = []
const townsIn = new Map<string, Place[]>()
let row = 0
for await (const line of lines("data/geonames-all/populated.tsv")) {
  const c = line.split("\t")
  const people = +c[14] || 0
  if (!people && !/^PPLA/.test(c[7]) && row++ % OF !== S) continue
  if (/^PPL(Q|W|H|CH)$/.test(c[7]) || !idOf.has(c[8])) continue
  const place = { name: c[1], others: others(c[3]), country: c[8], a1: c[10], a2: c[11], people, tested: isTested(+c[4], +c[5]) }
  if (people >= 500) known.push(place)
  else villages.push(place)
  if (people >= 5000) for (const key of [`${c[8]}.${c[10]}.${c[11]}`, `${c[8]}.${c[10]}`]) townsIn.get(key)?.push(place) ?? townsIn.set(key, [place])
}
const postal: Place[] = []
const cities = new Set(known.filter((p) => p.people > 15_000).flatMap((p) => [p.name, ...p.others].map(fold)))
let postalRow = 0
const postalCount = new Map<string, number>()
for await (const line of lines("data/geonames-postcodes/allCountries.txt")) {
  const c = line.split("\t")
  const many = postalCount.get(c[0]) ?? 0
  if (!idOf.has(c[0]) || many >= 25_000 || postalRow++ % OF !== S && many > 400) continue
  postalCount.set(c[0], many + 1)
  const name = c[2].replace(/\s*\(.*\)$/, "")
  postal.push({ name, others: [], country: c[0], a1: "", a2: "", people: 0, tested: isTested(+c[9], +c[10]), code: c[1], codes: [c[3], c[4], c[5], c[6]] })
}

/** Draws a country by the size of its list to a power, then a member, by weight if there is one. */
function drawer<T extends { country: string }>(list: T[], power: number, weight?: (x: T) => number) {
  const groups = [...byCountry(list).values()].map((members) => {
    let sum = 0
    const sums = Float64Array.from(members, (m) => (sum += weight ? weight(m) : 1))
    return { members, sums, sum }
  })
  let total = 0
  const totals = Float64Array.from(groups, (g) => (total += g.sum ** power))
  const find = (sums: Float64Array, at: number) => {
    let low = 0, high = sums.length - 1
    while (low < high) { const mid = (low + high) >> 1; if (sums[mid] > at) high = mid; else low = mid + 1 }
    return low
  }
  return () => {
    const g = groups[find(totals, next() * total)]
    return g.members[find(g.sums, next() * g.sum)]
  }
}
const bigTown = drawer(known, 1, (p) => p.people ** 0.75)
const anyTown = drawer(known, 0.6)
const village = drawer(villages, 0.6)
// Nearly the same for every country, whatever its size.
const evenPost = drawer(postal, 0.2)
const evenTown = drawer(known.concat(villages), 0.25)
const uncoded = drawer(known.filter((p) => p.country in CODE_FORMS), 0.45, (p) => p.people ** 0.6)
const postTown = drawer(postal, 0.5) // flat, because a small country has to be told from its neighbours as surely as a large one
const peopleIn = new Map([...byCountry(known)].map(([c, list]) => [c, list.reduce((sum, p) => sum + p.people, 0)]))
const postalIn = new Map([...byCountry(postal)].map(([c, list]) => [c, list.length]))
const barePostcode = drawer(postal, 0.6, (p) => (peopleIn.get(p.country) ?? 1000) / postalIn.get(p.country)!)
const area = drawer([...areas.values()].filter((a) => a.level < 3), 0.5, (a) => (a.level === 1 ? 8 : 1))
const load = (file: string) => readFileSync(`${D}/${file}`, "utf8").trimEnd().split("\n").map((l) => l.split("\t")).filter((c) => idOf.has(c[0])).map((c) => ({ country: c[0], a1: c[1], a2: c[2], name: c[5], others: others(c[7] ?? "") }))
const airport = drawer(load("airports.tsv"), 0.95)
const sight = drawer(load("sights.tsv").filter((_, i) => i % 4 === S % 4 || OF < 4), 0.75)

const display = new Map<string, Intl.DisplayNames>()
const inLanguage = (country: string, language: string) => {
  try { return (display.get(language) ?? display.set(language, new Intl.DisplayNames(language, { type: "region" })).get(language)!).of(country) ?? country } catch { return country }
}
const COMMON = ["en", "en", "en", "fr", "es", "de", "pt", "it", "ru", "pl", "nl", "ja", "zh", "ar", "tr"]
function countryWritten(country: string) {
  const r = next()
  if (r < 0.45) return inLanguage(country, "en")
  if (r < 0.65) return inLanguage(country, pick(languages.get(country)?.length ? languages.get(country)! : ["en"]).slice(0, 2))
  if (r < 0.85 && NICKNAMES[country]) return pick(NICKNAMES[country].split(","))
  if (r < 0.93) return inLanguage(country, pick(COMMON))
  if (r < 0.96) return country
  return pick(countryNames.get(country) ?? [country])
}
const cyrillic = /[\u0400-\u052f]/, arabic = /[\u0600-\u06ff]/
const OWN_SCRIPT = new Map<string, RegExp>([..."RU UA BY BG RS MK KZ KG MN".split(" ").map((c) => [c, cyrillic] as const), ..."EG SA IR IQ SY JO LB AE KW QA OM YE LY TN DZ MA SD PK AF".split(" ").map((c) => [c, arabic] as const), ["GR", /[\u0370-\u03ff]/], ["CY", /[\u0370-\u03ff]/], ["IL", /[\u0590-\u05ff]/], ["TH", /[\u0e00-\u0e7f]/], ["IN", /[\u0900-\u0d7f]/], ["NP", /[\u0900-\u097f]/], ["BD", /[\u0980-\u09ff]/], ["GE", /[\u10a0-\u10ff]/], ["AM", /[\u0530-\u058f]/], ["ET", /[\u1200-\u137f]/], ["LK", /[\u0b80-\u0dff]/]])
const short = new Map(Object.entries(SHORT).flatMap(([c, text]) => text.split(";").map((pair) => pair.split("=")).map(([name, forms]) => [`${c} ${fold(name)}`, forms.split(",")] as const)))
for (const [c, text] of Object.entries(CODES)) for (const pair of text.split(", ")) {
  const [code, name] = pair.split("=")
  const key = `${c} ${fold(name)}`
  if (!/^\d/.test(code)) short.set(key, [...(short.get(key) ?? []), ...(code.length === 2 ? [code, code, code] : [code])])
}
const nameOf = (p: { name: string; others: string[] }, local = 0.25) => (p.others.length && chance(local) ? pick(p.others) : p.name)
const LOCAL = /[^\u0000-\u024f]/
const localOf = (names: string[]) => names.filter((n) => LOCAL.test(n))

function worded(country: string, name: string, p = 0.35) {
  const words = AREA_WORDS[country]
  if (!words || !chance(p)) return name
  const [before, after] = words.split("|").map((w) => (w ? w.split(",") : []))
  if (before.length && (chance(0.5) || !after.length)) return `${pick(before)} ${name}`
  const word = pick(after)
  return word.startsWith("-") ? name + word : `${name} ${word}`
}
/** The region a place is in, as a name, a short form or a code, or null when none is known. */
function region(p: Place): string | null {
  if (p.codes) {
    const [n1, c1, n2, c2] = p.codes
    if (/^[A-Z]{2,3}$/.test(c2) && chance(0.6)) return c2
    if (/^[A-Z]{2,3}$/.test(c1) && chance(0.5)) return c1
    const forms = short.get(`${p.country} ${fold(n1)}`)
    if (forms && chance(0.5)) return pick(forms)
    return n1 ? worded(p.country, n1, 0.15) : null
  }
  const at = areas.get(`${p.country}.${p.a1}`)
  if (!at) return null
  if (p.country === "US" && chance(0.6)) return p.a1
  const forms = short.get(`${p.country} ${fold(at.names[0])}`) ?? (p.country === "IT" ? short.get(`IT ${fold((areas.get(`IT.${p.a1}.${p.a2}`)?.names[0] ?? "").replace(/^.*\b(?:di|dell')\s?/, ""))}`) : undefined)
  if (forms && chance(0.6)) return pick(forms)
  return worded(p.country, chance(0.7) ? at.names[0] : pick(at.names), 0.2)
}
function district(p: Place): string | null {
  if (p.codes) return p.codes[2] ? worded(p.country, p.codes[2]) : null
  const at = areas.get(`${p.country}.${p.a1}.${p.a2}`)
  return at ? worded(p.country, chance(0.75) ? at.names[0] : pick(at.names)) : null
}

const SEPARATORS = [", ", ", ", ", ", ", ", ", ", ", ", " ", " ", " ", " - ", ",", "/", " / ", "-", " · ", "()", "()"]
function join(parts: (string | null)[]) {
  const said = parts.filter((p): p is string => !!p)
  const sign = pick(SEPARATORS)
  if (sign === "()") return said.length > 1 ? `${said.slice(0, -1).join(", ")} (${said.at(-1)})` : said[0]
  return said.join(sign)
}

const streetsOf = new Map(Object.entries(STREETS).flatMap(([cs, text]) => cs.split(" ").map((c) => [c, text] as const)))
const placesIn = byCountry([...known.filter((_, i) => i % 3 === 0), ...postal, ...villages.filter((_, i) => i % 4 === 0)])
const PEOPLE = "Main,Church,Park,High,Station,Mill,Victor Hugo,Jean Jaurès,Général de Gaulle,Gambetta,la Gare,l'Église,la République,Garibaldi,Roma,Dante,Mazzini,Hidalgo,Juárez,Bolívar,San Martín,Sucre,Mayor,Goethe,Schiller,Bahnhof,Haupt,Kirch,Dorf,Garten,Lenin,Ленина,Мира,Садовая,Шевченка,Центральна,Kościuszki,Mickiewicza,Polna,Leśna,Kossuth,Petőfi,Stor,Kyrk,Skole,Kirke,Mannerheim,15 de Novembro,Sete de Setembro,25 de Mayo,5 de Mayo,Atatürk,Cumhuriyet,Sudirman,Gandhi,MG,King,Queen,Washington,Oak,Maple,Elm,2nd,3rd,1st,42nd,West 26th,N 5th,la Paix,des Lilas,du Moulin,du Stade,Pasteur,Mozart,Verdi,Nerudova,Masarykova,Dlouhá,Vuka Karadžića,Tito,Eminescu".split(",")
const BARE = /^(RS|BA|HR|ME|MK|SI|SK|CZ|UY|AR|CL|PY)$/ // where a street is often written without a word for street
function street(country: string): string {
  const text = streetsOf.get(country) ?? pick(["f:|Street,Road,Avenue", "l:|Street,Road", "f:rue,avenue|"])
  const [before, after] = text.slice(2).split("|").map((w) => (w ? w.split(",") : []))
  const inner = chance(0.68) ? pick(placesIn.get(country) ?? known).name.split(/[ ,(/-]/).slice(0, chance(0.8) ? 1 : 2).join(" ") : chance(0.05) ? bigTown().name : pick(PEOPLE)
  const number = String(Math.floor(next() ** 2.2 * 400) + 1) + (chance(0.06) ? pick(["a", "b", "c", "d", "bis", "A", "B", "/2", "/1", "-12", ".1", ".2"]) : "")
  let name: string
  if (BARE.test(country) ? chance(0.5) : chance(0.1)) name = inner // "Vuka Karadžića 12"
  else if (before.length && (!after.length || chance(0.6))) name = `${pick(before)} ${inner}`
  else { const word = pick(after); name = /^[a-zß]/.test(word) && word.length > 2 && !/\.$/.test(word) ? `${inner}${word}` : `${inner} ${word.trim()}` }
  if (chance(0.1)) return name
  const how = text[0]
  if (how === "x") return `${name.split(" ")[0]} ${Math.floor(next() * 120) + 1} # ${Math.floor(next() * 90) + 1}-${Math.floor(next() * 90) + 1}`
  return how === "f" ? `${number}${chance(0.1) ? "," : ""} ${name}` : how === "c" ? `${name}, ${number}` : `${name} ${number}`
}
const letters = "ABCEGHJKLMNPRSTVXY"
function postcode(p: Place): string {
  let code = p.code!
  // Real addresses have codes that no list holds, so the reader mustn't rely on finding them.
  if (chance(0.08)) code = code.replace(/\d$/, String(Math.floor(next() * 10)))
  else if (chance(0.12)) code = code.replace(/\d/g, (d, at) => (at || chance(0.5) ? String(Math.floor(next() * 10)) : d))
  if (p.country === "CA" && code.length === 3) code += `${chance(0.8) ? " " : ""}${Math.floor(next() * 10)}${pick(letters)}${Math.floor(next() * 10)}`
  if (p.country === "GB" && chance(0.8)) code += ` ${Math.floor(next() * 10)}${pick(letters)}${pick(letters)}`
  if (p.country === "NL" && /^\d{4}$/.test(code)) code += `${chance(0.7) ? " " : ""}${pick(letters)}${pick(letters)}`
  if (p.country === "JP") return (chance(0.4) ? "〒" : "") + code
  const plate = PLATES[p.country]
  return plate && chance(0.12) ? (/\./.test(plate) || plate.length > 2 ? `${plate} ${code}` : `${plate}-${code}`) : code
}
/** Whether the country writes the postcode after the town. */
const AFTER = new Set("US CA GB AU NZ IN PK ZA IE JP KR TW TH MY PH ID BD LK CN SG RU UA BY KZ BR SA EG IR".split(" "))
function withPostcode(p: Place, more: string | null) {
  if (chance(0.12)) return join([p.name, more]) // left out, so that the town alone has to do
  const code = postcode(p)
  if (AFTER.has(p.country) ? chance(0.85) : chance(0.08)) return p.country === "BR" && more ? `${p.name} - ${more}, ${code}` : `${p.name}${more ? `${pick([", ", " "])}${more}` : ""}${pick([" ", " ", ", "])}${code}`
  return `${chance(0.1) ? `(${code})` : code} ${p.name}${more ? pick([`, ${more}`, ` (${more})`, ` ${more}`]) : ""}`
}

/** Chinese, Japanese and Korean addresses, from the largest area down, without spaces. */
function chain(p: Place): string | null {
  const parts = [`${p.country}.${p.a1}`, `${p.country}.${p.a1}.${p.a2}`].map((k) => localOf(areas.get(k)?.names ?? []).filter((n) => /[\u3040-\u9fff\uac00-\ud7af]/.test(n))).map((n) => (n.length ? pick(n) : ""))
  const own = localOf(p.others)
  const said = [chance(0.75) ? parts[0] : "", chance(0.7) ? parts[1] : "", own.length && chance(0.75) ? pick(own) : ""].filter(Boolean)
  if (!said.length) return null
  let text = said.join(p.country === "KR" ? " " : pick(["", "", "", "", " ", "-", "·"]))
  if (chance(0.3)) text += p.country === "JP" ? pick([`${Math.ceil(next() * 9)}-${Math.ceil(next() * 30)}-${Math.ceil(next() * 20)}`, `${pick("一二三四五六")}丁目${Math.ceil(next() * 30)}番${Math.ceil(next() * 20)}号`, `${Math.ceil(next() * 5)}丁目${Math.ceil(next() * 30)}-${Math.ceil(next() * 20)}`]) : p.country === "KR" ? ` ${Math.ceil(next() * 200)}` : `${pick(["人民", "中山", "建设", "解放", "中正", "民生", "文化"])}${pick(["路", "街", "大道", "東路", "西路"])}${Math.ceil(next() * 300)}${pick(["号", "號"])}`
  if (p.country === "JP" && chance(0.15)) text = `〒${100 + Math.floor(next() * 899)}-${String(Math.floor(next() * 9999)).padStart(4, "0")} ${text}`
  if (chance(0.08)) text = pick(NICKNAMES[p.country]?.split(",").filter((n) => LOCAL.test(n)) ?? [""]) + text
  return text
}
/** A place and its areas in the country's own script. */
const NEITHER = /^(CN|JP|TW|HK|MO|KR)$/
const localPlace = drawer(known.concat(villages).filter((p) => !NEITHER.test(p.country) && localOf(p.others).length && localOf(areas.get(`${p.country}.${p.a1}`)?.names ?? []).length > 0 && OWN_SCRIPT.has(p.country)), 0.6)
function ownScript(p: Place) {
  const own = (names: string[]) => names.filter((n) => OWN_SCRIPT.get(p.country)!.test(n))
  const name = own(p.others)
  if (!name.length) return null
  const areaNames = [`${p.country}.${p.a1}.${p.a2}`, `${p.country}.${p.a1}`].map((k) => own(areas.get(k)?.names ?? []))
  const said = [areaNames[0].length && chance(0.35) ? pick(areaNames[0]) : null, areaNames[1].length && chance(0.6) ? worded(p.country, pick(areaNames[1]), 0.25) : null, chance(0.2) ? inLanguage(p.country, (languages.get(p.country) ?? ["en"])[0]) : null]
  const front = p.country === "BG" ? ["с. ", "гр. "] : p.country === "UA" ? ["с. ", "м. ", "смт "] : p.country === "RU" || p.country === "BY" ? ["г. ", "д. ", "с. ", "п. "] : null
  const first = front && chance(0.15) ? pick(front) + pick(name) : pick(name)
  return chance(0.8) ? join([first, ...said]) : join([...said.reverse(), first])
}
const asian = known.concat(villages).filter((p) => /^(CN|JP|TW|HK|MO|KR)$/.test(p.country) && localOf(p.others).length)
const asianPlace = drawer(asian, 0.4)

// Labels of a browser in its languages: short text people meet on screens, and none of it a place.
const labels: string[] = []
const browser = "/root/.cache/ms-playwright"
const chrome = readdirSync(browser).find((d) => /^chromium-/.test(d))!
const labelsIn = `${browser}/${chrome}/chrome-linux64/locales`
for (const file of readdirSync(labelsIn).filter((f) => !f.includes("_"))) {
  const data = readFileSync(`${labelsIn}/${file}`)
  const view = new DataView(data.buffer, data.byteOffset, data.length)
  const [encoding, resources] = [data[4], view.getUint16(8, true)]
  for (let i = 0; i < resources; i++) {
    const [from, to] = [view.getUint32(12 + i * 6 + 2, true), view.getUint32(12 + (i + 1) * 6 + 2, true)]
    if (to - from < 2 || to - from > 160) continue
    const text = data.subarray(from, to).toString(encoding === 2 ? "utf16le" : "utf8")
    if (!/[<>{}$\n]/.test(text) && text.length < 60 && !cities.has(fold(text))) for (let n = file.startsWith("en") ? 4 : 1; n > 0; n--) labels.push(text)
  }
}
const phrases = /const PHRASES = `([^`]*)`/.exec(readFileSync("forward/both/src/everyday.ts", "utf8"))![1].split(/[,\n]/).map((s) => s.trim()).filter((s) => s && !cities.has(fold(s)))
const vocabulary = labels.filter((l) => /^[\x00-\x7f]+$/.test(l)).flatMap((l) => l.split(/\s+/)).filter((w) => /^[a-zA-Z]{2,12}$/.test(w))
const digits = (s: string) => s.replace(/#/g, () => String(Math.floor(next() * 10)))
const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
const KEYS_ALL = ["qwertyuiop", "asdfghjkl", "asdfghjkl", "zxcvbnm", "йцукенгшщз", "фывапролдж", "ضصثقفغعه", "abcdefghijklmnopqrstuvwxyz"]
const dates = COMMON.flatMap((l) => [{ dateStyle: "long" }, { dateStyle: "medium" }, { month: "long", year: "numeric" }, { weekday: "long" }, { month: "long" }, { day: "numeric", month: "short" }, { weekday: "short", hour: "numeric" }].map((f) => new Intl.DateTimeFormat(l, f as Intl.DateTimeFormatOptions)))
const money = COMMON.map((l) => new Intl.DisplayNames(l, { type: "currency" }))
const person = () => (chance(0.75) ? `${chance(0.08) ? pick(["Dr. ", "Mr. ", "Mrs ", "Prof. ", "Herr ", "Mme "]) : ""}${pick(FIRST)} ${pick(LAST)}` : chance(0.5) ? `${pick(LAST)}, ${pick(FIRST)[0]}.` : pick(FIRST))
const everyday = EVERYDAY.filter((s) => !cities.has(fold(s)))
// Brotli carries a list of 13,504 words common on web pages, in English, Spanish, Russian, Chinese, Arabic and Hindi, and Node carries brotli.
const placeNames = new Set([...cities, ...[...areas.values()].flatMap((a) => a.names.map(fold)), ...Object.values(NICKNAMES).flatMap((n) => n.split(",").map(fold)), ...COMMON.flatMap((l) => [...idOf.keys()].map((c) => fold(new Intl.DisplayNames(l, { type: "region" }).of(c) ?? "")))])
const webWords: string[] = []
{
  const node = readFileSync(process.execPath)
  let at = node.indexOf("timedownlifeleftback")
  for (const [i, power] of [10, 10, 11, 11, 10, 10, 10, 10, 10, 9, 9, 8, 7, 7, 8, 7, 7, 6, 6, 5, 5].entries())
    for (let n = 2 ** power; n > 0; n--, at += i + 4) {
      const word = node.toString("utf8", at, at + i + 4).trim()
      if (/^[\p{L}\p{M}][\p{L}\p{M}' -]+$/u.test(word) && !placeNames.has(fold(word))) webWords.push(word)
    }
}
if (S === 0) console.log(`${webWords.length} words of the web, such as ${webWords.filter((_, i) => i % 700 === 0).join(", ")}`)
// Nothing that bench/blanks.ts asks, in either half, may be learnt from. Both sets are read here only to leave them out.
const asked = new Set(["blanks", "blanks-more"].flatMap((file) => JSON.parse(readFileSync(`bench/${file}.json`, "utf8")).nonplaces.map((b: { text: string }) => fold(b.text) || b.text)))
const word = () => (chance(0.4) ? pick(everyday) : chance(0.5) ? pick(webWords) : chance(0.5) ? pick(vocabulary) : pick(labels).slice(0, 30))
const realCode = () => barePostcode().code!
function nothing(): string { for (;;) { const text = chance(0.5) ? numbered(word, realCode) : chance(0.09) ? (chance(0.9) ? newPerson() : `${pick(FIRST)} ${anyTown().name}`) : anything(); if (!asked.has(fold(text) || text)) return text } }
function anything(): string {
  if (chance(0.25)) return Array.from({ length: pick([1, 1, 1, 2, 2, 3]) }, () => pick(webWords)).join(" ")
  if (chance(0.28)) return chance(0.75) ? pick(everyday) : `${pick(everyday)} ${chance(0.5) ? pick(everyday) : pick(PRODUCTS)}`
  if (chance(0.3)) {
    const r = next()
    if (r < 0.3) return person()
    if (r < 0.5) return pick(dates).format(new Date(2015 + Math.floor(next() * 14), Math.floor(next() * 12), 1 + Math.floor(next() * 28)))
    if (r < 0.62) return `${pick(PRODUCTS)}${chance(0.4) ? ` ${pick(["Pro", "2", "X", "S23", "500ml", "Max", "15", "Air", "Plus", "v3", "HD", "XL", "2.0"])}` : ""}`
    if (r < 0.7) return digits(pick(["# kg", "##kg", "### USD", "$##", "€##", "## €", "£##.##", "## kr", "### руб.", "R$ ##,##", "¥####", "$##k-$###k", "## °C", "##x##", "#,###,###", "1e##", "####-####", "0##########", "+## ## #### ####", "+# (###) ###-####", "Tel. ### ### ###", "tel: ##########", "#############", "##########", "#######", "0.##", "ISBN ###-#-##-######-#", "PO#####", "RMA-####", "TCK-#####", "Nr. #####", "No. ####", "#st", "2##", "#h ##", "##:## - ##:##", "##-##", "20##-20##"]))
    if (r < 0.76) return pick(money).of(pick(["USD", "EUR", "GBP", "JPY", "CNY", "RUB", "INR", "BRL", "CHF", "SEK", "MXN", "PLN", "TRY", "KRW"])) ?? "dollar"
    if (r < 0.88) return Array.from({ length: 3 + Math.floor(next() * 8) }, () => pick(pick(KEYS_ALL))).join("")
    return `${pick(labels).slice(0, 40)} ${pick(phrases)}`
  }
  const r = next()
  if (r < 0.32) return pick(labels)
  if (r < 0.56) return pick(phrases)
  if (r < 0.63) return `${pick(vocabulary)} ${pick(vocabulary)}${chance(0.4) ? ` ${pick(vocabulary)}` : ""}`
  if (r < 0.68) return pick(vocabulary)
  if (r < 0.74) return digits(pick(SPACES)).replace(/^\w+/, (w) => (chance(0.3) ? w.toLowerCase() : w))
  if (r < 0.79) return digits(pick(["+## ### ######", "(###) ###-####", "###-####", "INV-####-####", "##/##/####", "##.##.####", "####-##-##", "##:##", "$###.##", "€##,##", "#####-#", "####-####", "ID ######", "SKU-####", "v#.#.#", "192.168.#.#", "##%", "#", "##", "###", "Q# ####", "#ABC###", "AB-####", "order #######"]))
  if (r < 0.83) { const k = pick(KEYS); const at = Math.floor(next() * 5); return (k.slice(at, at + 3 + Math.floor(next() * 5)) + (chance(0.3) ? ` ${pick(KEYS).slice(0, 4)}` : "")) }
  if (r < 0.85) return Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick("-.?*#/_!x0")).join("")
  if (r < 0.89) return `${pick(FIRST).toLowerCase()}${pick([".", "_", ""])}${pick(vocabulary)}@${pick(["gmail.com", "example.com", "outlook.com"])}`
  if (r < 0.91) return `${pick(["https://", "www.", ""])}${pick(vocabulary).toLowerCase()}.${pick(["com", "org", "io", "net"])}`
  if (r < 0.95) return `${pick(["see", "meet", "call", "ask", "the", "my", "your", "no", "any", "please", "a", "at the", "in the", "near the", "behind the", "for the"])} ${pick(vocabulary).toLowerCase()}`
  if (r < 0.97) return new Intl.DisplayNames(pick(COMMON), { type: "language" }).of(pick(COMMON)) ?? "English"
  return `${pick(FIRST)} ${pick(PEOPLE)}`
}

function untested(draw: () => Place) { for (;;) { const p = draw(); if (!p.tested) return p } }
const FRONT: Record<string, string[]> = { FR: ["Ville de ", "Mairie de ", "Centre ville "], DE: ["Stadt ", "Gemeinde ", "Innenstadt "], IT: ["Comune di ", "Centro "], ES: ["Ayuntamiento de ", "Centro "], BR: ["Cidade de ", "Centro "], US: ["Downtown ", "City of ", "near ", "Greater "], CA: ["Downtown ", "City of ", "Ville de "], GB: ["near ", "Central "] }
type Search = [country: string, form: string, text: string]
function search(): Search {
  if (chance(0.06)) return ["", "nothing", nothing()]
  if (chance(0.2)) { // a street and its town, with no postcode at all or a number that isn't one
    const p = untested(chance(0.5) ? evenTown : chance(0.4) ? evenPost : chance(0.6) ? anyTown : chance(0.6) ? village : bigTown), end = join([nameOf(p, 0.08), chance(0.4) ? region(p) : null])
    if (chance(0.12)) return [p.country, "number, town", `${Math.floor(10 ** (1 + next() * 3.5))}${pick([", ", ", ", " "])}${end}`]
    return [p.country, "street, town", `${street(p.country)}${pick([", ", ", ", " "])}${end}`]
  }
  if (chance(0.14)) {
    const p = untested(evenPost)
    return [p.country, "address", `${chance(0.75) ? `${street(p.country)}${pick([", ", ", ", " "])}` : ""}${withPostcode(p, chance(AFTER.has(p.country) ? 0.6 : 0.06) ? region(p) : null)}`]
  }
  if (chance(0.045)) { // countries whose postcodes GeoNames lacks
    const p = untested(uncoded), code = fill(pick(CODE_FORMS[p.country])), name = nameOf(p, 0.2)
    const town = chance(0.6) ? `${name}${pick([" ", " ", ", "])}${code}` : `${code} ${name}`
    return [p.country, "made-up postcode", `${chance(0.35) ? `${street(p.country)}, ` : ""}${town}${chance(0.15) ? `, ${countryWritten(p.country)}` : ""}`]
  }
  if (chance(0.07)) { const p = chance(0.7) ? bigTown() : anyTown(); const name = nameOf(p, 0.45); return [p.country, "name", chance(0.25) && name.length > 4 ? typo(name, next) : name] }
  const q = next()
  if (q < 0.045) { const p = untested(localPlace); const text = ownScript(p); if (text) return [p.country, "own script", text] }
  else if (q < 0.085) { // any words at all, then a town: the town decides
    const p = untested(chance(0.8) ? bigTown : anyTown)
    const before = chance(0.6) ? sight().name : chance(0.5) ? `${pick(vocabulary)} ${pick(vocabulary)}` : street(bigTown().country)
    const town = nameOf(p, 0.1)
    return [p.country, "words, town", chance(0.8) ? `${before}${pick([" ", " ", ", ", " - "])}${town}` : `${town} ${before}`]
  } else if (q < 0.195) return ["", "nothing", nothing()]
  else if (q < 0.285) { // an address the way registers and shops write it: street, postcode, town
    const p = untested(postTown)
    return [p.country, "address", `${chance(0.8) ? `${street(p.country)}${pick([", ", ", ", " "])}` : ""}${withPostcode(p, chance(AFTER.has(p.country) ? 0.7 : 0.08) ? region(p) : null)}`]
  } else if (q < 0.31) {
    const p = barePostcode(), more = chance(0.65) ? null : chance(0.6) ? region(p) : countryWritten(p.country)
    return [p.country, "postcode alone", more ? (AFTER.has(p.country) ? `${more} ${postcode(p)}` : `${postcode(p)}${pick([" ", ", "])}${more}`) : postcode(p)]
  }
  else if (q < 0.34) { // the same where nobody uses postcodes
    const p = untested(chance(0.5) ? anyTown : bigTown)
    return [p.country, "address", `${street(p.country)}${pick([", ", ", ", " "])}${join([p.name, chance(0.4) ? region(p) : null])}`]
  }
  const r = next()
  if (r < 0.27) {
    const p = chance(0.6) ? bigTown() : chance(0.6) ? anyTown() : village()
    return [p.country, "name", nameOf(p, 0.35)]
  }
  if (r < 0.45) { // with its region
    const p = untested(chance(0.4) ? bigTown : chance(0.5) ? anyTown : chance(0.6) ? village : postTown)
    return [p.country, "name, region", join([nameOf(p, 0.12), chance(0.18) ? district(p) : null, region(p), chance(0.2) ? countryWritten(p.country) : null])]
  }
  if (r < 0.54) { const p = untested(chance(0.5) ? bigTown : chance(0.5) ? anyTown : village); return [p.country, "name, country", join([nameOf(p, 0.15), countryWritten(p.country)])] }
  if (r < 0.60) {
    const a = area()
    const up = a.level === 2 && chance(0.4) ? areas.get(a.key.split(".").slice(0, 2).join("."))?.names[0] ?? null : null
    return [a.country, "area", join([worded(a.country, chance(0.7) ? a.names[0] : pick(a.names)), up, chance(0.15) ? countryWritten(a.country) : null])]
  }
  if (r < 0.61) { const c = bigTown().country; return [c, "country", countryWritten(c)] }
  if (r < 0.65) { const p = untested(chance(0.4) ? anyTown : village); return [p.country, "name, district", join([p.name, district(p), chance(0.4) ? region(p) : null])] }
  if (r < 0.72) { const p = untested(postTown); return [p.country, "postcode", withPostcode(p, chance(0.3) ? region(p) : chance(0.1) ? countryWritten(p.country) : null)] }
  if (r < 0.84) { // a street
    const p = untested(chance(0.55) ? postTown : chance(0.6) ? bigTown : anyTown)
    const end = p.code && chance(0.75) ? withPostcode(p, chance(0.5) ? region(p) : null) : join([p.name, chance(0.35) ? region(p) : null])
    const at = p.code && chance(0.12) ? postcode(p) : end
    const road = chance(0.05) ? digits(pick(["PO Box ###", "P.O. Box ##", "C.P. ##", "Apdo. ###", "BP ##"])) : street(p.country)
    return [p.country, "street", AFTER.has(p.country) && /^(RU|UA|BY|KZ)$/.test(p.country) && chance(0.6) ? `${end}, ${road}` : `${road}${pick([", ", ", ", " ", " ", " - "])}${end}${chance(0.12) ? `, ${countryWritten(p.country)}` : ""}`]
  }
  if (r < 0.89) { // a small place and its town
    for (;;) {
      const p = untested(chance(0.4) ? anyTown : village)
      const town = townsIn.get(`${p.country}.${p.a1}.${p.a2}`) ?? townsIn.get(`${p.country}.${p.a1}`)
      if (town) return [p.country, "part, town", join([p.name, pick(town).name, chance(0.3) ? region(p) : null, chance(0.1) ? countryWritten(p.country) : null])]
    }
  }
  if (r < 0.92) {
    const p = sight()
    const town = townsIn.get(`${p.country}.${p.a1}.${p.a2}`) ?? townsIn.get(`${p.country}.${p.a1}`)
    return [p.country, "sight", town && chance(0.8) ? `${p.name}${pick([" ", ", ", " "])}${pick(town).name}` : p.name]
  }
  if (r < 0.945) { const p = airport(); return [p.country, "airport", chance(0.85) ? p.name : nameOf(p, 1)] }
  if (r < 0.975) { const p = untested(asianPlace); return [p.country, "chain", chain(p) ?? p.name] }
  return ["", "nothing", nothing()]
}
function untidy([country, form, text]: Search): Search {
  if (country && chance(0.04) && FRONT[country]) text = pick(FRONT[country]) + text
  if (chance(0.3)) text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
  if (chance(0.12)) text = text.replaceAll(",", "")
  if (country && chance(0.09) && text.length > 4 && !/\d{3}/.test(text)) text = typo(text, next)
  const r = next()
  return [country, form, r < 0.33 ? text.toLowerCase() : r < 0.37 ? text.toUpperCase() : text]
}

const total = +count
const byHeart = openKnown(readFileSync(`${D}/${knownFile}.bin`))
let room = new Uint32Array(total * 70)
let used = 0
const lengths = new Uint8Array(total)
const wide = new Uint16Array(total)
const sample: string[] = []
for (let i = 0; i < total; i++) {
  const [country, form, text] = untidy(search())
  const f = features(text, byHeart)
  if (used + f.length > room.length) { const more = new Uint32Array(Math.ceil(room.length * 1.3)); more.set(room); room = more }
  room.set(f, used)
  used += f.length
  lengths[i] = f.length
  wide[i] = country ? idOf.get(country)! : 0
  if (sample.length < 6000) sample.push(`${country}\t${form}\t${text.replace(/\s+/g, " ")}`)
}
mkdirSync(`${D}/${folder}`, { recursive: true })
mkdirSync(`${D}/fit-${folder}`, { recursive: true })
writeFileSync(`${D}/${folder}/${shard}.bin`, new Uint8Array(room.buffer, 0, used * 4))
writeFileSync(`${D}/${folder}/${shard}.len`, lengths)
writeFileSync(`${D}/${folder}/${shard}.lab`, new Uint8Array(wide.buffer))
writeFileSync(`${D}/fit-${folder}/${shard}.tsv`, sample.join("\n") + "\n")
if (S === 0) console.log(`${known.length} towns, ${villages.length} villages, ${postal.length} postcodes, ${areas.size} areas, ${labels.length} labels; ${total} searches, ${(used / total).toFixed(1)} features each`)
