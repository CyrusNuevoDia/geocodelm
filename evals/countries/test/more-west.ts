// node --max-old-space-size=12000 evals/countries/test/more-west.ts
//
// Writes datasets/packs/test-us/more-west.jsonl, which is then copied beside this file: more searches for Canada, Mexico, Brazil, Germany, France,
// the United Kingdom, Italy and Spain. The rules, forms and names of the kinds are those of evals/countries/test/regional/west-make.ts, on places that
// its rows don't have yet. Prints counts for both halves, and examples from the tuning half only.
import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { distanceKm } from "../../places.ts"
import { isHeld, rows as earlier, type Row } from "./regional/rows.ts"

const data = new URL("../../../datasets/", import.meta.url).pathname
const KM = 25
const COUNTRIES = ["CA", "MX", "BR", "DE", "FR", "GB", "IT", "ES"]
const LETTERS: Record<string, string> = { œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ı: "i" }
const fold = (s: string) => s.toLowerCase().replace(/[œæßøłđı]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const plain = (s: string) => s.replace(/[ßæÆœŒ]/g, (c) => ({ ß: "ss", æ: "ae", Æ: "Ae", œ: "oe", Œ: "Oe" })[c]!).normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC")
const hash = (s: string) => createHash("sha256").update(`more west ${s}`).digest()
const inOrder = <T>(list: T[], key: (x: T) => string) => list.map((x) => [hash(key(x)).toString("hex"), x] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, x]) => x)
const pick = <T>(list: T[], key: string) => list[hash(`pick ${key}`)[0] % list.length]
type At = { lat: number; lng: number }
const km = (a: At, b: At) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const middle = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1]
const pushTo = <T>(map: Map<string, T[]>, key: string, value: T) => map.get(key)?.push(value) ?? map.set(key, [value])

// ---- The postcode file, one entry for each name in its district

type Post = At & { cc: string; code: string; name: string; a1: string; c1: string; a2: string; c2: string; a3: string; sure: string; known: boolean }
const NOT_A_PLACE = /cedex|urbano|estafeta|sector|\bkm\b|aeropuerto|fracc|unidad|parque|industrial|universi|ampliaci|conjunto|residencial|terminal|provincia|correo|zona|n[uú]mero|jardines|villas de|landgericht|gmbh|county|counties|government|\d/i
const groups = new Map<string, { row: Omit<Post, "known">; at: At[] }>()
const byName = new Map<string, { at: At; admins: string }[]>()
const canadian: { name: string; c1: string; code: string; at: At }[] = []
for (const line of readFileSync(`${data}geonames-postcodes/allCountries.txt`, "utf8").trimEnd().split("\n")) {
  const [cc, code, given, a1, c1, a2, c2, a3, , latText, lngText, sure] = line.split("\t")
  // The Isle of Man, Guernsey and Jersey are in Britain's file, but have ISO codes of their own.
  if (!COUNTRIES.includes(cc) || (cc === "GB" && /^(IM|GY|JE)/.test(code))) continue
  const at = { lat: +latText, lng: +lngText }
  if (cc === "CA") {
    if (code[1] !== "0" && +sure >= 4) canadian.push({ name: given, c1, code, at })
    continue
  }
  if (!(+sure >= 4 || cc === "BR")) continue
  const bracket = /^(.+) \((.+)\)$/.exec(given)
  const name = !bracket ? given : fold(bracket[2]) === fold(a3) ? bracket[1] : ""
  if (!/^\p{L}[\p{L}\p{M}'’ .-]{2,34}$/u.test(name) || NOT_A_PLACE.test(name)) continue
  pushTo(byName, `${cc}|${fold(name)}`, { at, admins: fold(`${a1} ${a2} ${a3}`) })
  const key = [cc, c1, a2, fold(name)].join("|")
  const group = groups.get(key) ?? groups.set(key, { row: { ...at, cc, code, name, a1, c1, a2, c2, a3, sure }, at: [] }).get(key)!
  group.at.push(at)
}
const posts: Post[] = []
for (const { row, at } of groups.values()) {
  const centre = { lat: middle(at.map((p) => p.lat)), lng: middle(at.map((p) => p.lng)) }
  if (at.every((p) => km(p, centre) <= 15)) posts.push({ ...row, ...centre, known: false })
}

// ---- Every settlement in GeoNames that shares a name with one of ours

type Settlement = At & { c1: string; name: string; population: number }
const towns = new Set<string>()
const townNames = new Map<string, At[]>()
for (const line of readFileSync(`${data}geonames/cities500.txt`, "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  towns.add(c[0])
  for (const name of new Set([c[1], c[2], ...c[3].split(",")].map(fold))) pushTo(townNames, `${c[8]}|${name}`, { lat: +c[4], lng: +c[5] })
}
for (const p of posts) p.known = (townNames.get(`${p.cc}|${fold(p.name)}`) ?? []).some((t) => km(t, p) <= KM)
const wanted = new Set(posts.map((p) => `${p.cc}|${fold(p.name)}`))
const settled = new Map<string, Settlement[]>()
const smallCanadian: Settlement[] = []
const canadianTowns: Settlement[] = []
const brazilian: Settlement[] = []
for await (const line of createInterface({ input: createReadStream(`${data}geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (!COUNTRIES.includes(c[8]) || /^PPL(Q|W|H|CH)$/.test(c[7])) continue
  const s = { lat: +c[4], lng: +c[5], c1: c[10], name: c[1], population: +c[14] }
  for (const name of new Set([c[1], c[2], ...c[3].split(",")].map(fold))) if (c[8] === "CA" || wanted.has(`${c[8]}|${name}`)) pushTo(settled, `${c[8]}|${name}`, s)
  if (c[8] === "CA" && /^PPL(A\d?)?$/.test(c[7])) (towns.has(c[0]) ? canadianTowns : smallCanadian).push(s)
  if (c[8] === "BR" && c[7] === "PPL" && !towns.has(c[0]) && /^\p{L}[\p{L}\p{M}'’ .-]{3,28}$/u.test(c[1]) && !NOT_A_PLACE.test(c[1])) {
    brazilian.push(s)
    pushTo(settled, `BR|${fold(c[1])}`, s)
  }
}
const namesakes = (cc: string, name: string, at: At) => (settled.get(`${cc}|${fold(name)}`) ?? []).filter((s) => km(s, at) > KM)
// The postcode file and GeoNames number the regions of some countries differently, so learn which is which from the places in both.
const votes = new Map<string, Map<string, number>>()
for (const p of posts)
  for (const s of settled.get(`${p.cc}|${fold(p.name)}`) ?? [])
    if (km(s, p) <= 10) {
      const tally = votes.get(`${p.cc}|${p.c1}`) ?? votes.set(`${p.cc}|${p.c1}`, new Map()).get(`${p.cc}|${p.c1}`)!
      tally.set(s.c1, (tally.get(s.c1) ?? 0) + 1)
    }
const regionOf = (p: Post) => [...(votes.get(`${p.cc}|${p.c1}`) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0]
const postNamesakes = (p: Post) => (byName.get(`${p.cc}|${fold(p.name)}`) ?? []).filter((o) => km(o.at, p) > KM)
/** Nothing else of this name in the region (or country), so the words settle which place is meant. */
const uniqueInRegion = (p: Post) => {
  const region = regionOf(p)
  return !!region && !namesakes(p.cc, p.name, p).some((s) => s.c1 === region) && !postNamesakes(p).some((o) => o.admins.startsWith(fold(p.a1)))
}
const uniqueInCountry = (p: Post) => !namesakes(p.cc, p.name, p).length && !postNamesakes(p).length
/** Brazil's list is of municipalities, and some are larger than Belgium. Keep those near a settlement of that name. */
const nearItsTown = (p: Post) => p.cc !== "BR" || (settled.get(`${p.cc}|${fold(p.name)}`) ?? []).some((s) => km(s, p) <= 12)

// ---- Rows

const rows: Row[] = []
const queries = new Set(earlier.map((r) => fold(r.query)))
const taken = new Map<string, At[]>()
for (const r of earlier) pushTo(taken, r.country, r)
const isTaken = (cc: string, at: At) => (taken.get(cc) ?? []).some((t) => Math.abs(t.lat - at.lat) < 0.03 && km(t, at) < 3)
function add(row: Omit<Row, "km">) {
  if (queries.has(fold(row.query))) return false
  queries.add(fold(row.query))
  pushTo(taken, row.country, { lat: row.lat, lng: row.lng })
  rows.push({ group: row.group, country: row.country, kind: row.kind, query: row.query, lat: +row.lat.toFixed(4), lng: +row.lng.toFixed(4), km: KM, source: row.source })
  return true
}
const SURE: Record<string, string> = { "2": "postcodes, estimated", "4": "postcodes, matched to GeoNames", "5": "postcodes, own coordinates", "6": "postcodes, own coordinates" }
type Form = (p: Post, n: number) => string
const ordered = Map.groupBy(inOrder(posts.filter(nearItsTown), (p) => `${p.cc} ${p.code} ${p.name}`), (p) => p.cc)
function generate(group: string, kind: string, caps: Record<string, number>, from: (p: Post) => boolean, form: (p: Post) => Form[]) {
  for (const [cc, cap] of Object.entries(caps)) {
    let count = 0
    for (const p of ordered.get(cc)!) {
      if (count === cap) break
      if (!from(p) || isTaken(cc, p)) continue
      const query = pick(form(p), p.code + p.name)(p, 1 + (hash(p.name)[1] % 180))
      const [first, second] = query.split(/ ?[,(]/).map(fold)
      if (/undefined|\(\)|, ,|, $|de ,/.test(query) || (group === "europe" && first === second)) continue
      if (add({ group, country: cc, kind, query, lat: p.lat, lng: p.lng, source: SURE[p.sure] })) count++
    }
    if (count < cap) console.log(`only ${count} of ${cap}: ${cc}, ${kind}`)
  }
}

const MX: Record<string, string[]> = {
  "01": ["Ags.", "Aguascalientes"], "02": ["B.C.", "BC", "Baja California"], "03": ["B.C.S.", "BCS"], "04": ["Camp.", "Campeche"], "05": ["Coah.", "Coahuila"], "06": ["Col.", "Colima"], "07": ["Chis.", "Chiapas"], "08": ["Chih.", "Chihuahua"],
  "10": ["Dgo.", "Durango"], "11": ["Gto.", "Guanajuato"], "12": ["Gro.", "Guerrero"], "13": ["Hgo.", "Hidalgo"], "14": ["Jal.", "Jalisco"], "15": ["Edo. Méx.", "Estado de México", "Edomex"], "16": ["Mich.", "Michoacán"], "17": ["Mor.", "Morelos"], "18": ["Nay.", "Nayarit"],
  "19": ["N.L.", "Nuevo León"], "20": ["Oax.", "Oaxaca"], "21": ["Pue.", "Puebla"], "22": ["Qro.", "Querétaro"], "23": ["Q. Roo", "Quintana Roo"], "24": ["S.L.P.", "San Luis Potosí"], "25": ["Sin.", "Sinaloa"], "26": ["Son.", "Sonora"], "27": ["Tab.", "Tabasco"],
  "28": ["Tamps.", "Tamaulipas"], "29": ["Tlax.", "Tlaxcala"], "30": ["Ver.", "Veracruz"], "31": ["Yuc.", "Yucatán"], "32": ["Zac.", "Zacatecas"], "09": ["CDMX", "Ciudad de México"],
}
const BR: Record<string, [string, string]> = {
  "15": ["MG", "Minas Gerais"], "27": ["SP", "São Paulo"], "23": ["RS", "Rio Grande do Sul"], "05": ["BA", "Bahia"], "18": ["PR", "Paraná"], "26": ["SC", "Santa Catarina"], "29": ["GO", "Goiás"], "17": ["PB", "Paraíba"], "20": ["PI", "Piauí"], "13": ["MA", "Maranhão"], "30": ["PE", "Pernambuco"], "06": ["CE", "Ceará"], "22": ["RN", "Rio Grande do Norte"], "16": ["PA", "Pará"],
  "31": ["TO", "Tocantins"], "14": ["MT", "Mato Grosso"], "02": ["AL", "Alagoas"], "21": ["RJ", "Rio de Janeiro"], "11": ["MS", "Mato Grosso do Sul"], "08": ["ES", "Espírito Santo"], "28": ["SE", "Sergipe"], "04": ["AM", "Amazonas"], "24": ["RO", "Rondônia"], "01": ["AC", "Acre"], "07": ["DF", "Distrito Federal"], "03": ["AP", "Amapá"], "25": ["RR", "Roraima"],
}
const mxState = (p: Post) => pick(MX[p.c1] ?? [p.a1], p.name)
const NAMED: Record<string, string[]> = { FR: ["France"], DE: ["Deutschland"], IT: ["Italia"], ES: ["España"], GB: ["UK", "United Kingdom"] }
const land = (p: Post) => pick(NAMED[p.cc], p.name)
const WITH_REGION: Record<string, Form[]> = {
  MX: [(p) => `${p.name}, ${mxState(p)}`, (p) => `${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `${p.name}, Mpio. de ${p.a2}, ${mxState(p)}`, (p) => `${p.name.toUpperCase()}, ${mxState(p).toUpperCase()}, MÉXICO`],
  BR: [(p) => `${p.name}/${BR[p.c1]?.[0]}`, (p) => `${p.name} - ${BR[p.c1]?.[0]}`, (p) => `${p.name}, ${BR[p.c1]?.[1]}`, (p) => `${p.name} ${BR[p.c1]?.[0]} Brasil`, (p) => `${p.name.toUpperCase()}-${BR[p.c1]?.[0]}`, (p) => `Prefeitura Municipal de ${p.name} - ${BR[p.c1]?.[0]}`],
  FR: [(p) => `${p.name} (${p.c2})`, (p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a2})`],
  DE: [(p) => `${p.name} (${p.a3.replace(/^Landkreis /, "Lkr. ")})`, (p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, ${p.a3}`],
  IT: [(p) => `${p.name} (${p.c2})`, (p) => `${p.name}, prov. di ${p.a2}`, (p) => `${p.name} ${p.c2}`],
  ES: [(p) => `${p.name} (${p.a2})`, (p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a3})`],
  GB: [(p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a2})`, (p) => `${p.name}, nr ${p.code}, ${p.a2}`],
}
const PREFIX: Record<string, string> = { DE: "D-", FR: "F-", IT: "I-", ES: "E-" }
const POSTCODE: Form[] = [(p) => `${p.code} ${p.name}`, (p) => `${PREFIX[p.cc]}${p.code} ${p.name}`, (p) => `${p.code} ${p.name}, ${land(p)}`]
const letters = (p: Post) => ["AB", "CD", "EK", "GH", "JX", "LP"][hash(p.name)[2] % 6]
const ADDRESS: Record<string, Form> = {
  FR: (p, n) => `${n} rue de l'Église, ${p.code} ${p.name}`, DE: (p, n) => `Hauptstr. ${n}, ${p.code} ${p.name}`, IT: (p, n) => `Via Roma ${n}, ${p.code} ${p.name} (${p.c2})`, ES: (p, n) => `C/ Mayor, ${n}, ${p.code} ${p.name} (${p.a2})`,
  GB: (p, n) => `${n} High Street, ${p.name}, ${p.a2}, ${p.code} ${1 + (n % 9)}${letters(p)}`, MX: (p, n) => `Calle Hidalgo ${n}, ${p.name}, C.P. ${p.code}, ${p.a2}, ${mxState(p)}`, BR: (p, n) => `Rua XV de Novembro, ${n} - Centro, ${p.name} - ${BR[p.c1]?.[0]}, ${p.code}`,
}
const hasAccent = (p: Post) => plain(p.name) !== p.name
const clueOnly = (p: Post) => new Set(namesakes(p.cc, p.name, p).filter((s) => s.c1 !== regionOf(p)).map((s) => s.c1)).size >= 2 && uniqueInRegion(p)
const withRegion = (p: Post) => WITH_REGION[p.cc]
const withoutAccents = (p: Post) => WITH_REGION[p.cc].map((form) => (q: Post, n: number) => plain(form(q, n)))
const address = (p: Post) => [ADDRESS[p.cc]]
const each = (count: number, countries = ["DE", "FR", "GB", "IT", "ES"]) => Object.fromEntries(countries.map((cc) => [cc, count]))

const latin = "latin-america"
generate(latin, "shared name, only the state tells", { MX: 300, BR: 300 }, clueOnly, (p) => WITH_REGION[p.cc].slice(0, 2))
generate(latin, "Mexican colonia or locality with its municipality", { MX: 450 }, (p) => p.a2 !== "" && fold(p.a2) !== fold(p.name) && uniqueInRegion(p), () => [(p) => `Col. ${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `Colonia ${p.name}, ${p.code} ${p.a2}, ${mxState(p)}`])
generate(latin, "Brazilian town with its state", { BR: 600 }, uniqueInRegion, withRegion)
generate(latin, "accents left out", { MX: 350, BR: 450 }, (p) => hasAccent(p) && uniqueInRegion(p), withoutAccents)
generate(latin, "town with its state", { MX: 350 }, (p) => p.known && uniqueInRegion(p), withRegion)
generate(latin, "village with its state", { MX: 450 }, (p) => !p.known && uniqueInRegion(p), withRegion)
generate(latin, "street address", { MX: 350, BR: 500 }, uniqueInRegion, address)
generate("europe", "accents left out", each(300, ["DE", "FR", "ES"]), (p) => hasAccent(p) && uniqueInRegion(p), withoutAccents)
generate("europe", "town and country in its own language", { ...each(350), GB: 450 }, (p) => p.known && uniqueInCountry(p), () => [(p) => `${p.name} ${land(p)}`, (p) => `${p.name}, ${land(p)}`])
generate("europe", "town with its district or region", { ...each(400), GB: 550 }, (p) => p.known && uniqueInRegion(p), withRegion)
generate("europe", "village with its district or region", { ...each(450), GB: 650 }, (p) => !p.known && uniqueInRegion(p), withRegion)
generate("europe", "postcode and town", each(400, ["DE", "FR", "IT", "ES"]), () => true, () => POSTCODE)
generate("europe", "street address", { ...each(400), GB: 550 }, () => true, address)

// Brazil's postcode file has no villages, so these are GeoNames'.
let villages = 0
for (const s of inOrder(brazilian, (s) => `BR ${s.name} ${s.lat}`)) {
  if (villages === 350) break
  if (!BR[s.c1] || isTaken("BR", s) || namesakes("BR", s.name, s).some((o) => o.c1 === s.c1)) continue
  const [short, long] = BR[s.c1]
  if (add({ group: latin, country: "BR", kind: "village with its state", query: pick([`${s.name} - ${short}`, `${s.name}, ${long}`, `${s.name}/${short}`, `${s.name}, ${long}, Brasil`], s.name), lat: s.lat, lng: s.lng, source: "GeoNames' full list" })) villages++
}

// ---- Canada: its postcode file has only the first half of each code, with the parts of a city in brackets

const PROVINCE: Record<string, { code: string; long: string; old: string; fr: string; frShort: string }> = {
  QC: { code: "10", long: "Quebec", old: "Que.", fr: "Québec", frShort: "Qc" }, ON: { code: "08", long: "Ontario", old: "Ont.", fr: "Ontario", frShort: "Ont." }, BC: { code: "02", long: "British Columbia", old: "B.C.", fr: "Colombie-Britannique", frShort: "C.-B." }, AB: { code: "01", long: "Alberta", old: "Alta.", fr: "Alberta", frShort: "Alb." },
  SK: { code: "11", long: "Saskatchewan", old: "Sask.", fr: "Saskatchewan", frShort: "Sask." }, MB: { code: "03", long: "Manitoba", old: "Man.", fr: "Manitoba", frShort: "Man." }, NS: { code: "07", long: "Nova Scotia", old: "N.S.", fr: "Nouvelle-Écosse", frShort: "N.-É." }, NB: { code: "04", long: "New Brunswick", old: "N.B.", fr: "Nouveau-Brunswick", frShort: "N.-B." },
  NL: { code: "05", long: "Newfoundland and Labrador", old: "Nfld.", fr: "Terre-Neuve-et-Labrador", frShort: "T.-N.-L." }, PE: { code: "09", long: "Prince Edward Island", old: "P.E.I.", fr: "Île-du-Prince-Édouard", frShort: "Î.-P.-É." }, YT: { code: "12", long: "Yukon", old: "Yukon", fr: "Yukon", frShort: "Yn" }, NT: { code: "13", long: "Northwest Territories", old: "N.W.T.", fr: "Territoires du Nord-Ouest", frShort: "T.N.-O." }, NU: { code: "14", long: "Nunavut", old: "Nunavut", fr: "Nunavut", frShort: "Nt" },
}
type Canadian = { name: string; city: string; c1: string; code: string; at: At }
const ends = (code: string, name: string) => `${code} ${1 + (hash(name)[3] % 9)}${"ABEGHJKLMN"[hash(name)[4] % 10]}${1 + (hash(name)[5] % 9)}`
const parts: Canadian[] = []
const plainTowns: Canadian[] = []
for (const { name, c1, code, at } of canadian) {
  const inside = /^(.+?) \((.+)\)$/.exec(name)
  if (inside) for (const part of inside[2].split("/").map((s) => s.trim())) if (/^\p{L}[\p{L}'’ .-]{3,24}$/u.test(part) && !/central|city|cent(re|er)|^(north|south|east|west)|downtown|business|industrial|outskirts/i.test(part)) parts.push({ name: part, city: inside[1].replace(/^(Downtown|Central|North|South|East|West) (?=Toronto|Montreal|Vancouver|Ottawa)/, ""), c1, code, at })
  if (!inside && !/ (north|south|east|west|central|northeast|northwest|southeast|southwest|outer|inner|upper|lower|outskirts)\b| and |\d/i.test(` ${name}`) && !NOT_A_PLACE.test(name)) plainTowns.push({ name, city: "", c1, code, at })
}
const canadaRivals = (name: string, c1: string, at: At) => (settled.get(`CA|${fold(name)}`) ?? []).some((s) => s.c1 === PROVINCE[c1].code && km(s, at) > KM)
function canada(kind: string, cap: number, from: Canadian[], source: string, forms: (c: Canadian) => string[]) {
  let count = 0
  for (const c of inOrder(from, (c) => `${c.name} ${c.code} ${kind}`)) {
    if (count === cap) return
    // The parts of a city share its code's point, so they can't be told apart by place. Their names can.
    if ((c.city ? queries.has(fold(`${c.city} ${c.name}`)) : isTaken("CA", c.at)) || canadaRivals(c.city || c.name, c.c1, c.at)) continue
    if (!add({ group: "canada", country: "CA", kind, query: pick(forms(c), c.name), lat: c.at.lat, lng: c.at.lng, source })) continue
    if (c.city) queries.add(fold(`${c.city} ${c.name}`))
    count++
  }
  console.log(`only ${count} of ${cap}: CA, ${kind}`)
}
const P = (c: Canadian) => PROVINCE[c.c1]
const provinceOf = new Map(Object.entries(PROVINCE).map(([short, p]) => [p.code, short]))
// Some of GeoNames' Canadian towns sit in the empty middle of their province (Godefroy in Québec). Outside the north, keep those with company.
const cell = (s: At, up = 0, right = 0) => `${Math.floor(s.lat * 4) + up},${Math.floor(s.lng * 4) + right}`
const inCell = new Map<string, number>()
for (const s of [...canadianTowns, ...smallCanadian]) inCell.set(cell(s), (inCell.get(cell(s)) ?? 0) + 1)
const hasCompany = (s: Settlement) => ["12", "13", "14"].includes(s.c1) || [-1, 0, 1].flatMap((up) => [-1, 0, 1].map((right) => inCell.get(cell(s, up, right)) ?? 0)).reduce((a, b) => a + b) >= 3
const fromGeoNames = (list: Settlement[]): Canadian[] => list.filter((s) => provinceOf.has(s.c1) && hasCompany(s) && /^\p{L}[\p{L}'’ .-]{3,28}$/u.test(s.name)).map((s) => ({ name: s.name, city: "", c1: provinceOf.get(s.c1)!, code: "", at: s }))
const [fromPost, fromTowns] = ["postcodes, matched or own coordinates", "GeoNames cities500"]
const FRENCH = (c: Canadian) => [`${c.name} (${P(c).fr})`, `${c.name}, ${P(c).frShort}`, `${c.name} (${P(c).frShort})`, `Ville de ${c.name}, ${P(c).fr}`, `${c.name.replace(/^Sainte-/, "Ste-").replace(/^Saint-/, "St-")}, ${P(c).fr}, Canada`]
const ENGLISH = (c: Canadian) => [`${c.name} ${c.c1}`, `${c.name}, ${c.c1}`, `${c.name}, ${P(c).old}`, `${c.name}, ${P(c).long}`, `${c.name}, ${c.c1}, Canada`, `${c.name.toUpperCase()} ${c.c1}`]
const inFrench = (c: Canadian) => c.c1 === "QC" || c.c1 === "NB"
canada("neighbourhood and city", 500, parts, fromPost, (c) => [`${c.name}, ${c.city}`, `${c.name}, ${c.city} ${c.c1}`, `${c.name}, ${c.city}, ${P(c).long}`, `${c.city} - ${c.name}`])
canada("address with its postal code", 250, plainTowns, fromPost, (c) => (c.c1 === "QC" ? [`${1 + hash(c.name)[6]}, rue Principale, ${c.name} (Québec) ${ends(c.code, c.name)}`, `C.P. ${1 + hash(c.name)[6]}, ${c.name} QC ${ends(c.code, c.name)}`] : [`${1 + hash(c.name)[6]} Main St, ${c.name}, ${c.c1} ${ends(c.code, c.name)}`, `PO Box ${1 + hash(c.name)[6]}, ${c.name} ${c.c1}  ${ends(c.code, c.name)}`]))
canada("town in Québec or New Brunswick, in French", 100, plainTowns.filter(inFrench), fromPost, FRENCH)
canada("town with its province", 150, plainTowns, fromPost, ENGLISH)
// The postcode file names too few towns, so the rest come from GeoNames.
canada("town in Québec or New Brunswick, in French", 250, fromGeoNames(canadianTowns).filter(inFrench), fromTowns, FRENCH)
canada("town with its province", 350, fromGeoNames(canadianTowns), fromTowns, ENGLISH)
canada("small community with its province", 500, fromGeoNames(smallCanadian), "GeoNames' full list", (c) => [`${c.name} ${c.c1}`, `${c.name}, ${c.c1}`, `${c.name}, ${P(c).old}`, `${c.name}, ${P(c).long}`, `${c.name}, ${P(c).long}, Canada`])

// ---- Checks, then the file

if (rows.some((r) => !(Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) || !r.query.trim() || /undefined|NaN/.test(r.query))) throw Error("broken row")
mkdirSync(`${data}packs/test-us`, { recursive: true })
writeFileSync(`${data}packs/test-us/more-west.jsonl`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
const tuning = rows.filter((r) => !isHeld(r))
const tally = (key: (r: Row) => string) => Object.fromEntries([...new Set(rows.map(key))].sort().map((k) => [k, { all: rows.filter((r) => key(r) === k).length, tuning: tuning.filter((r) => key(r) === k).length }]))
console.table(tally((r) => r.country))
console.table(tally((r) => `${r.country} ${r.kind}`))
console.table(tally((r) => `${r.country} ${r.source}`))
for (const k of new Set(rows.map((r) => `${r.country} | ${r.kind}`))) console.log(`${k}: ${tuning.filter((r) => `${r.country} | ${r.kind}` === k).slice(0, 8).map((r) => `${r.query} -> ${r.lat},${r.lng}`).join(" ; ")}`)
