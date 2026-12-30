// node --max-old-space-size=9500 models/router/build/searches.ts <shard> <of> <count> <known> [seed] [folder]
// Writes searches the way people type them, each with its country, for train.py and for fitting the weights:
//   datasets/packs/router/<folder>/<shard>.{bin,len,lab}  hashed features, how many each search has, and the country (0 for text that's no place)
//   datasets/packs/router/fit-<folder>/<shard>.tsv              the text of the first 6,000: country, form, search
// Bare names may come from any place. Everything longer uses places that aren't in evals/countries/test/rows.ts.
import { createReadStream, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { random, typo } from "../../../evals/noise.ts"
import { placeOf, rows } from "../../../evals/countries/test/rows.ts"
import { features, fold, openKnown } from "../src/text.ts"
import { CODE_FORMS, maker } from "./numbers.ts"
import { AREA_WORDS, CODES, EVERYDAY, FIRST, LAST, NICKNAMES, PLATES, SHORT, PRODUCTS, SPACES, STREETS } from "./words.ts"

const [shard, of, count, knownFile, seed = "1", folder = `train-${knownFile}`] = process.argv.slice(2)
const OF = +of, S = +shard % OF // each shard reads its own part of the long lists
const next = random(`searches ${seed} ${shard}`)
const chance = (p: number) => next() < p
const pick = <T>(list: ArrayLike<T>): T => list[Math.floor(next() * list.length)]
const D = "datasets/packs/router"
const { fill, person: newPerson, numbered } = maker(next)

type Place = { name: string; others: string[]; country: string; a1: string; a2: string; people: number; tested: boolean; code?: string; codes?: [string, string, string, string] }
const info = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t"))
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
for (const line of readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n")) {
  const [key, name] = line.split("\t")
  const known = areas.get(key)
  if (known) known.names.unshift(name)
}
const byCountry = <T extends { country: string }>(list: T[]) => Map.groupBy(list, (x) => x.country)
const areasOf = byCountry([...areas.values()])

const known: Place[] = [], villages: Place[] = []
const townsIn = new Map<string, Place[]>()
let row = 0
for await (const line of lines("datasets/geonames-all/populated.tsv")) {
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
for await (const line of lines("datasets/geonames-postcodes/allCountries.txt")) {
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
const PHRASES = `unknown,not known,not specified,unspecified,not provided,not given,not available,not applicable,not set,not stated,not sure,none,nothing,no,yes,yeah,ok,okay,maybe,n a,na,nil,null,undefined,nan,void,empty,blank,missing,default,tbd,tbc,tba,to be determined,to be confirmed,to be announced,pending,test,testing,sample,example,dummy,placeholder,lorem ipsum,todo,fixme,true,false,error,invalid,not found,other,others,misc,various,multiple,multiple locations,several,any,any location,anywhere,everywhere,nowhere,somewhere,worldwide,world,the world,in the world,global,globally,international,internet,on the internet,online,virtual,remote,remotely,fully remote,hybrid,onsite,work from home,working from home,wfh,home,at home,home office,my home,my house,here,there,in transit,on the road,travelling,traveling,outer space,space,moon,the moon,mars,planet earth,cloud,the cloud,see above,see below,same,same as above,as above,ditto,see description,see attached,see notes,see website,enter,your location,your city,your address,your name,enter text,type here,choose,select,click here,location,address,city,town,country,region,state,street,hello,hi,hey,thanks,thank you,please,sorry,welcome,goodbye,bye,good morning,i do not know,i don t know,don t know,dunno,idk,no idea,prefer not to say,private,confidential,secret,anonymous,none of your business,call me,please call,call before delivery,call for details,contact us,contact me,contact,on request,price on request,upon request,free,free of charge,gratis,sale,discount,off,price,per hour,per day,per month,per year,hour,hours,day,days,week,weeks,month,months,year,years,today,tomorrow,yesterday,now,later,never,always,soon,asap,morning,afternoon,evening,night,noon,midnight,student,teacher,engineer,software engineer,developer,designer,manager,director,assistant,consultant,nurse,doctor,lawyer,driver,retired,unemployed,self employed,freelance,freelancer,ceo,founder,owner,male,female,man,woman,married,single,living the dream,looking for work,new opportunities,open to work,office,main office,head office,headquarters,hq,warehouse,reception,conference room,meeting room,room,suite,floor,ground floor,first floor,basement,parking,parking lot,building,apartment,entrance,lobby,kitchen,garage,back door,front door,company,inc,ltd,llc,corp,gmbh,order,order number,invoice,item,product,delivery,pickup,quantity,phone,email,website,windows,version,pro,max,plus
inconnu,inconnue,non renseigné,non précisé,non spécifié,non communiqué,non disponible,sans objet,aucun,aucune,néant,rien,à définir,à déterminer,à préciser,à confirmer,oui,non,peut être,merci,bonjour,salut,s il vous plaît,je ne sais pas,ne sait pas,partout,n importe où,nulle part,ailleurs,dans le monde,monde entier,à distance,télétravail,en ligne,chez moi,à la maison,maison,domicile,voir description,voir ci dessus,idem,sur demande,sur devis,gratuit,bureau,siège social,siège,rez de chaussée,étage,salle de réunion,entrepôt,bâtiment,appartement,étudiant,étudiante,ingénieur,retraité,aujourd hui,demain,hier,maintenant,jamais,toujours,commande,facture,livraison,adresse,ville,pays
unbekannt,nicht bekannt,nicht angegeben,keine angabe,keine angaben,ohne angabe,entfällt,nicht zutreffend,nicht verfügbar,keine,keiner,kein,nichts,noch offen,wird noch bekannt gegeben,offen,ja,nein,vielleicht,danke,bitte,hallo,guten tag,ich weiß nicht,weiß nicht,keine ahnung,überall,weltweit,egal,irgendwo,nirgends,nirgendwo,unterwegs,deutschlandweit,europaweit,online,im internet,homeoffice,zuhause,zu hause,siehe oben,siehe beschreibung,siehe anhang,dito,auf anfrage,kostenlos,umsonst,büro,hauptsitz,zentrale,erdgeschoss,obergeschoss,keller,stock,lager,besprechungsraum,parkplatz,gebäude,wohnung,schüler,rentner,ingenieur,heute,morgen,gestern,jetzt,nie,immer,bestellung,rechnung,lieferung,adresse,stadt,land,verschiedene,diverse
desconocido,desconocida,no especificado,sin especificar,sin datos,sin información,no disponible,no aplica,no procede,ninguno,ninguna,nada,por definir,por determinar,por confirmar,pendiente,sin número,sin nombre,s n,sí,quizás,tal vez,gracias,hola,por favor,buenos días,no sé,no lo sé,ni idea,en todas partes,cualquier lugar,en cualquier lugar,todo el mundo,mundial,en línea,remoto,a distancia,teletrabajo,mi casa,en casa,casa,ver descripción,ver arriba,ídem,a consultar,consultar precio,gratis,gratuito,oficina,oficina principal,sede,planta baja,piso,almacén,bodega,sala de reuniones,estacionamiento,edificio,estudiante,ingeniero,jubilado,hoy,mañana,ayer,ahora,nunca,siempre,pedido,factura,entrega,dirección,ciudad,país,varios,varias
desconhecido,desconhecida,não informado,não especificado,sem informação,não disponível,não se aplica,não aplicável,nenhum,nenhuma,nada,a definir,a confirmar,a combinar,pendente,sem número,sim,não,talvez,obrigado,obrigada,olá,oi,por favor,bom dia,não sei,sei lá,em todo lugar,qualquer lugar,todo o mundo,mundo todo,remoto,à distância,teletrabalho,trabalho remoto,minha casa,em casa,ver descrição,idem,sob consulta,grátis,gratuito,escritório,sede,térreo,andar,armazém,sala de reuniões,estacionamento,prédio,estudante,engenheiro,aposentado,hoje,amanhã,ontem,agora,nunca,sempre,encomenda,entrega,endereço,cidade,país,vários
sconosciuto,sconosciuta,non specificato,non indicato,non disponibile,non applicabile,nessuno,nessuna,niente,nulla,da definire,da confermare,in attesa,sì,forse,grazie,ciao,per favore,prego,buongiorno,non so,non lo so,boh,ovunque,dappertutto,in tutto il mondo,mondo,da remoto,telelavoro,casa mia,a casa,casa,vedi descrizione,vedi sopra,idem,su richiesta,gratis,gratuito,ufficio,sede,piano terra,piano,magazzino,sala riunioni,parcheggio,edificio,studente,ingegnere,pensionato,oggi,domani,ieri,adesso,mai,sempre,ordine,fattura,consegna,indirizzo,città,paese,vari,varie
onbekend,niet bekend,niet opgegeven,niet van toepassing,nvt,geen,niets,nog te bepalen,ja,nee,misschien,bedankt,dank je,hallo,alstublieft,geen idee,weet ik niet,ik weet het niet,overal,wereldwijd,nergens,op afstand,thuis,thuiswerk,zie beschrijving,zie boven,op aanvraag,gratis,kantoor,hoofdkantoor,begane grond,verdieping,magazijn,vergaderzaal,parkeerplaats,vandaag,morgen,gisteren,nooit,altijd,bestelling,factuur,adres,stad,diverse
nieznany,nieznane,nieznana,brak,brak danych,nie dotyczy,nie podano,do ustalenia,żaden,nic,tak,nie,może,dziękuję,dzięki,proszę,cześć,dzień dobry,nie wiem,wszędzie,gdziekolwiek,nigdzie,cały świat,zdalnie,praca zdalna,w domu,dom,patrz opis,jak wyżej,na zapytanie,za darmo,bezpłatnie,biuro,siedziba,parter,piętro,magazyn,sala konferencyjna,dzisiaj,jutro,wczoraj,nigdy,zawsze,zamówienie,faktura,adres,miasto,różne
ukjent,okänd,okänt,ukendt,ikke oppgitt,ikke angitt,ej angivet,ikke angivet,ej angiven,ingen,inget,intet,ingenting,ej tillämpligt,ikke relevant,ja,nej,nei,kanskje,kanske,måske,tack,takk,tak,hej,hei,vet ikke,vet inte,vet ej,ved ikke,overalt,överallt,hela världen,hele verden,hjemmekontor,hemma,hjemme,distans,distansarbete,fjernarbejde,se beskrivning,se beskrivelse,på forespørsel,gratis,kontor,huvudkontor,hovedkontor,bottenvåning,første etasje,lager,i dag,idag,i morgon,i morgen,i går,aldri,aldrig,alltid,altid,tuntematon,ei tiedossa,ei saatavilla,ei mitään,kyllä,ei,ehkä,kiitos,en tiedä,kaikkialla,maailmanlaajuinen,etätyö,kotona,toimisto,tänään,huomenna,eilen
neznámý,neznámé,neuvedeno,neznámy,neuvedené,žádný,žádná,nic,nic,ano,ne,možná,děkuji,díky,ďakujem,prosím,ahoj,dobrý den,nevím,neviem,všude,kdekoliv,celý svět,na dálku,práce z domova,doma,viz popis,na dotaz,zdarma,kancelář,přízemí,patro,sklad,dnes,zítra,včera,nikdy,vždy,adresa,město,ismeretlen,nincs megadva,nincs adat,nem elérhető,nincs,semmi,igen,nem,talán,köszönöm,szia,kérem,nem tudom,bárhol,mindenhol,világszerte,távmunka,otthon,ingyenes,iroda,földszint,emelet,raktár,ma,holnap,tegnap,soha,mindig
necunoscut,nespecificat,nu se aplică,nu este cazul,niciunul,nimic,da,nu,poate,mulțumesc,salut,vă rog,nu știu,oriunde,peste tot,în toată lumea,la distanță,acasă,vezi descrierea,la cerere,gratuit,birou,sediu,parter,etaj,depozit,azi,mâine,ieri,niciodată,mereu,nepoznato,nije navedeno,neznano,nema,nijedan,ništa,nič,možda,morda,hvala,molim,bok,zdravo,ne znam,ne vem,svuda,svugdje,povsod,cijeli svijet,na daljinu,rad od kuće,kod kuće,besplatno,brezplačno,ured,kancelarija,pisarna,prizemlje,danas,danes,sutra,jutri,jučer,juče,včeraj
bilinmiyor,belirtilmemiş,belirtilmedi,yok,hiçbiri,hiç,uygulanamaz,mevcut değil,evet,hayır,belki,teşekkürler,teşekkür ederim,merhaba,lütfen,bilmiyorum,her yer,her yerde,herhangi bir yer,hiçbir yer,dünya,tüm dünya,uzaktan,uzaktan çalışma,evden çalışma,evde,ev,açıklamaya bakın,ücretsiz,bedava,ofis,merkez ofis,zemin kat,kat,depo,toplantı odası,otopark,öğrenci,mühendis,bugün,yarın,dün,şimdi,asla,her zaman,sipariş,fatura,teslimat,adres,şehir,ülke,çeşitli
неизвестно,неизвестный,не указано,не указан,не задано,нет данных,не применимо,недоступно,нет,никакой,ничего,уточняется,да,может быть,спасибо,пожалуйста,привет,здравствуйте,добрый день,не знаю,понятия не имею,везде,где угодно,где то,нигде,весь мир,по всему миру,мир,онлайн,интернет,удаленно,удалённо,удаленная работа,дистанционно,дома,дом,мой дом,см описание,смотри описание,см выше,то же,по запросу,договорная,бесплатно,цена,руб,рублей,офис,главный офис,первый этаж,этаж,подвал,склад,переговорная,парковка,здание,квартира,студент,инженер,пенсионер,сегодня,завтра,вчера,сейчас,никогда,всегда,заказ,счет,доставка,адрес,город,страна,разное,тест,ооо,оао,зао,ип
невідомо,не вказано,немає,немає даних,нічого,так,ні,можливо,дякую,будь ласка,привіт,не знаю,всюди,будь де,весь світ,віддалено,дистанційно,вдома,безкоштовно,офіс,склад,сьогодні,завтра,вчора,ніколи,завжди,неизвестен,не е посочено,няма,нищо,не,благодаря,моля,здравей,не знам,навсякъде,по целия свят,дистанционно,вкъщи,безплатно,офис,днес,утре,никога,винаги,непознато,није наведено,нема,ништа,хвала,свуда,бесплатно
άγνωστο,άγνωστη,άγνωστος,δεν ορίζεται,δεν αναφέρεται,μη διαθέσιμο,δεν ισχύει,κανένα,κανένας,τίποτα,ναι,όχι,ίσως,ευχαριστώ,παρακαλώ,γεια,γεια σας,δεν ξέρω,παντού,οπουδήποτε,πουθενά,όλος ο κόσμος,εξ αποστάσεως,τηλεργασία,στο σπίτι,σπίτι,δείτε περιγραφή,δωρεάν,γραφείο,ισόγειο,όροφος,αποθήκη,σήμερα,αύριο,χθες,ποτέ,πάντα
غير معروف,غير محدد,غير متوفر,غير متاح,لا ينطبق,لا يوجد,لا شيء,لاشيء,بدون,مجهول,نعم,لا,ربما,شكرا,من فضلك,مرحبا,السلام عليكم,لا أعرف,لا اعرف,لا أدري,في كل مكان,أي مكان,العالم,كل العالم,عن بعد,العمل عن بعد,عبر الإنترنت,اون لاين,في المنزل,المنزل,البيت,انظر الوصف,مجاني,مجانا,السعر عند الطلب,مكتب,المكتب الرئيسي,الطابق الأرضي,مستودع,غرفة الاجتماعات,طالب,طالبة,مهندس,اليوم,غدا,أمس,الآن,أبدا,دائما,العنوان,المدينة,نامشخص,نامعلوم,ندارد,هیچ,هیچکدام,بله,خیر,نه,شاید,متشکرم,ممنون,سلام,لطفا,نمی دانم,نمیدانم,همه جا,هر کجا,سراسر جهان,دورکاری,در خانه,خانه,رایگان,دفتر,امروز,فردا,دیروز,ہاں,نہیں,شکریہ,گھر,دفتر,مفت
לא ידוע,לא צוין,לא רלוונטי,לא זמין,אין,כלום,כן,לא,אולי,תודה,תודה רבה,בבקשה,שלום,לא יודע,לא יודעת,אין לי מושג,בכל מקום,כל העולם,מרחוק,עבודה מהבית,בבית,הבית,ראה תיאור,חינם,משרד,משרד ראשי,קומת קרקע,קומה,מחסן,סטודנט,מהנדס,היום,מחר,אתמול,אף פעם,תמיד
अज्ञात,अनजान,पता नहीं,मालूम नहीं,उपलब्ध नहीं,लागू नहीं,निर्दिष्ट नहीं,कोई नहीं,कुछ नहीं,हाँ,हां,नहीं,शायद,धन्यवाद,शुक्रिया,नमस्ते,कृपया,मुझे नहीं पता,हर जगह,कहीं भी,दुनिया,पूरी दुनिया,ऑनलाइन,घर,घर पर,घर से काम,मुफ्त,मुफ़्त,कार्यालय,ऑफिस,छात्र,आज,कल,अभी,कभी नहीं,पता,শুধু,অজানা,জানি না,কোনটি না,হ্যাঁ,না,ধন্যবাদ,বাড়ি,অফিস,বিনামূল্যে,আজ,காலி,தெரியாது,இல்லை,ஆம்,நன்றி,வீடு
ไม่ระบุ,ไม่ทราบ,ไม่รู้,ไม่มี,ไม่มีข้อมูล,ไม่เกี่ยวข้อง,ใช่,ไม่ใช่,ไม่,อาจจะ,ขอบคุณ,สวัสดี,กรุณา,ทุกที่,ที่ไหนก็ได้,ทั่วโลก,ออนไลน์,ทำงานที่บ้าน,ที่บ้าน,บ้าน,ฟรี,สำนักงาน,สำนักงานใหญ่,ชั้นล่าง,โกดัง,ห้องประชุม,นักเรียน,นักศึกษา,วันนี้,พรุ่งนี้,เมื่อวาน,ที่อยู่
không rõ,không biết,không có,không xác định,chưa xác định,không áp dụng,không,có,cảm ơn,xin chào,làm ơn,tôi không biết,mọi nơi,khắp nơi,bất cứ đâu,toàn thế giới,trực tuyến,từ xa,làm việc từ xa,làm việc tại nhà,ở nhà,nhà,miễn phí,văn phòng,tầng trệt,kho,phòng họp,sinh viên,hôm nay,ngày mai,hôm qua,địa chỉ
tidak diketahui,tidak tahu,tidak ada,tidak tersedia,tidak berlaku,belum ditentukan,ya,tidak,mungkin,terima kasih,halo,tolong,di mana saja,dimana saja,seluruh dunia,daring,jarak jauh,kerja dari rumah,di rumah,rumah,lihat deskripsi,gratis,percuma,kantor,pejabat,kantor pusat,lantai dasar,gudang,ruang rapat,mahasiswa,pelajar,hari ini,besok,kemarin,sekarang,alamat,hindi alam,wala,oo,hindi,salamat,kahit saan,sa bahay,libre,sijui,hakuna,ndiyo,hapana,asante,nyumbani,ofisi,popote
未知,不明,不详,不詳,未填写,未指定,未提供,未定,待定,无,無,没有,沒有,暂无,不适用,不適用,空,是,否,不是,也许,谢谢,謝謝,你好,您好,请,不知道,不清楚,随便,任何地方,到处,全世界,全球,世界,国外,海外,线上,在线,網上,网上,远程,遠程,远程办公,居家办公,在家办公,家,我家,在家,见描述,见说明,同上,免费,免費,面议,面議,价格面议,办公室,辦公室,总部,總部,总公司,会议室,會議室,一楼,仓库,倉庫,停车场,学生,學生,老师,工程师,退休,今天,明天,昨天,现在,从不,订单,發票,发票,地址,城市,国家,测试,測試,保密
不明,未定,未設定,未入力,未記入,未回答,該当なし,なし,無し,ない,特になし,その他,はい,いいえ,ありがとう,ありがとうございます,こんにちは,お願いします,わからない,わかりません,分からない,知らない,どこでも,どこか,全国,世界中,世界,海外,オンライン,インターネット,リモート,リモートワーク,テレワーク,フルリモート,在宅,在宅勤務,自宅,家,うち,上記参照,同上,同じ,要相談,応相談,無料,価格応相談,オフィス,事務所,本社,会議室,一階,1階,倉庫,駐車場,受付,学生,会社員,エンジニア,主婦,無職,今日,明日,昨日,今,秘密,非公開,テスト,注文番号,注文,請求書,住所,市,国,株式会社
미정,미상,미지정,미입력,알 수 없음,알수없음,모름,모르겠음,몰라요,모르겠습니다,없음,해당 없음,해당없음,없습니다,기타,네,예,아니요,아니오,감사합니다,고맙습니다,안녕하세요,안녕,부탁드립니다,어디나,어디든지,아무데나,전국,전세계,세계,해외,온라인,인터넷,원격,원격근무,원격 근무,재택,재택근무,재택 근무,집,우리집,자택,상동,무료,협의,추후 협의,사무실,본사,회의실,일층,1층,창고,주차장,학생,회사원,개발자,무직,오늘,내일,어제,지금,비공개,비밀,테스트,주문번호,주소,도시,나라,주식회사
submit,cancel,save,save changes,next,back,previous,continue,close,open,delete,edit,update,add,add new,remove,search,search here,filter,sort by,reset,clear,apply,confirm,sign in,sign up,log in,log out,register,password,username,user name,first name,last name,full name,surname,date of birth,phone number,email address,zip code,street address,address line 1,address line 2,country/region,select one,select your city,select country,please select,choose an option,choose file,enter your address,enter city,enter location,current location,use my location,required,optional,required field,learn more,read more,show more,see all,view details,add to cart,checkout,buy now,subscribe,about us,help,settings,profile,my account,dashboard,home page,menu,terms and conditions,privacy policy,accept all cookies,loading,loading...,no results found,error 404,page not found,access denied,invalid input,download,upload,print,share,copy link,rechercher,envoyer,valider,suivant,retour,annuler,mot de passe,nom,prénom,code postal,suchen,absenden,weiter,zurück,abbrechen,vorname,nachname,postleitzahl,ort,buscar,enviar,siguiente,cancelar,contraseña,apellido,código postal,cerca,invia,avanti,annulla,cognome,pesquisar,próximo,senha,szukaj,dalej,поиск,отправить,далее,пароль,検索,送信,搜索,提交
hello there,how are you,how are you?,what's up,whats up,lol,lmao,haha,hahaha,omg,wtf,idc,brb,btw,thx,thanks a lot,thank you so much,you're welcome,no problem,see you later,see you tomorrow,good night,good luck,happy birthday,congratulations,i'm sorry,excuse me,of course,sounds good,sounds great,let me know,text me,i love you,miss you,are you there,where are you,where are you?,on my way,be right back,just kidding,never mind,not yet,not really,why not,who cares,whatever,cool,nice,awesome,great,perfect,wow,really?,come here,go away,leave me alone,ask me,dm me,guess,somewhere over the rainbow,in your heart,ca va,comment ça va,à bientôt,wie geht's,bis bald,qué tal,hasta luego,come stai,a dopo,tudo bem,как дела,пока,ok thanks,no thanks,maybe later
fyi,rsvp,faq,eta,eod,pto,ooo,hr,it,pr,r&d,qa,ui,ux,api,sql,html,css,json,xml,pdf,usb,led,lcd,gps,atm,pin,sms,vat,vpn,wifi,nato,unesco,nasa,fbi,cia,who,uefa,fifa,nba,nfl,bbc,cnn,ibm,bmw,kfc,dhl,ups,fedex,usps,mba,phd,bsc,diy,gmo,lgbt,ngo,pos,sku,isbn,iban,swift,crm,erp,kpi,roi,b2b,b2c,saas,gdpr,ai,ml,vr,ar,eu,un,utc,gmt,cet,est,pst,utc+2,gmt-5,eastern time,pacific standard time
downtown,the countryside,the city,the suburbs,near the beach,by the sea,by the river,in the mountains,the north,the south,up north,down south,the west coast,the east coast,out of town,abroad,overseas,the village,a small town,small town,big city,middle of nowhere,in the middle of nowhere,around the corner,next door,across the street,the office,my place,your place,my hometown,hometown,the bus,the train,the airport,the station,the park,the forest,the island,the desert,an island,a farm,the universe,all over the place,here and there,centre ville,à la campagne,au bord de la mer,auf dem land,am meer,en el campo,la playa,in campagna,al mare,на даче,в деревне,田舎,郊外
leave at the door,leave at front door,leave with neighbour,leave with neighbor,ring the bell,ring bell twice,do not ring,do not bend,fragile,handle with care,call on arrival,side entrance,gate code 1234,beware of the dog,deliver after 5pm,signature required,no signature needed,put it in the garage,behind the bins,with the concierge,in the mailbox,use the back entrance,please knock,second house on the left,next to the pharmacy,opposite the church,behind the supermarket,code porte,sonner deux fois,laisser chez le voisin,bitte klingeln,beim nachbarn abgeben,dejar en la puerta,llamar antes,lasciare al portiere,this side up,return to sender
apple,banana,table,chair,window,door,river,mountain,flower,garden,bottle,paper,pencil,book,music,dance,sport,football,basketball,tennis,water,fire,wind,earth,summer,winter,spring,autumn,dog,cat,horse,bird,fish,tree,grass,stone,metal,wood,glass,plastic,cotton,leather,silver,gold,iron,copper,bread,sugar,salt,pepper,happy,sad,angry,quick,slow,strong,weak,heavy,light,dark,bright,clean,dirty,full,hot,cold,warm,young,old,new,modern,ancient,early,late,run,walk,jump,swim,fly,drive,eat,drink,sleep,read,write,speak,listen,watch,play,work,study,learn,teach,buy,sell,pay,start,stop,begin,finish,love,hate,hope,dream,peace,freedom,justice,truth,beauty,power,energy,money,time,life,death,family,friend,mother,father,brother,sister,child,baby,boy,girl,people,person,hand,foot,head,heart,eye,nose,mouth,hair,skin,blood,bone,car,bus,train,plane,ship,bicycle,truck,road,bridge,tunnel,camera,printer,battery,cable,engine,wheel,shirt,shoes,jacket,trousers,hat,gloves,ring,wallet,keys,umbrella,blanket,pillow,mirror,candle,basket,ladder,hammer,needle,rope,ticket,letter,stamp,market,shop,hotel,hospital,church,museum,theatre,bank,police,army,king,queen,president,government,law,tax,contract,insurance,chaise,fenêtre,chien,chat,voiture,livre,fleur,amour,tisch,fenster,hund,katze,buch,blume,liebe,mesa,ventana,perro,gato,libro,flor,amor,tavolo,finestra,cane,gatto,fiore,amore,cadeira,janela,cachorro,стол,окно,собака,кошка,книга,цветок,любовь,椅子,窓,犬,猫,本,花,愛
hogwarts,narnia,mordor,middle-earth,middle earth,rivendell,gondor,the shire,westeros,king's landing,winterfell,gotham,gotham city,metropolis,wakanda,asgard,tatooine,coruscant,endor,hoth,neverland,wonderland,oz,emerald city,atlantis,el dorado,shangri-la,camelot,avalon,bikini bottom,south park,springfield elementary,azeroth,hyrule,skyrim,tamriel,zion,pandora,krypton,vulcan,dune,arrakis,smallville,hogsmeade,diagon alley,jupiter,saturn,venus,milky way,heaven,hell,the matrix,cyberspace,the metaverse,limbo,utopia,la la land,cloud nine,fantasy land`
const phrases = PHRASES.split(/[,\n]/).map((s) => s.trim()).filter((s) => s && !cities.has(fold(s)))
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
// Nothing that evals/forward/blanks.ts asks, in either half, may be learnt from. Both sets are read here only to leave them out.
const asked = new Set(["blanks", "blanks-more"].flatMap((file) => JSON.parse(readFileSync(`evals/forward/${file}.json`, "utf8")).nonplaces.map((b: { text: string }) => fold(b.text) || b.text)))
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
