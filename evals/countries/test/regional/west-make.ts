// node --max-old-space-size=6000 evals/countries/test/regional/west-make.ts
//
// Writes datasets/regions/west/west.jsonl, which is then copied beside this file. See README-americas-europe.md for the rules.
// Prints counts for both halves, and examples and problems from the tuning half only.
import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { distanceKm } from "../../../places.ts"
import { isHeld, type Row } from "./rows.ts"

const data = new URL("../../../../datasets/", import.meta.url).pathname
const KM = 25
const LETTERS: Record<string, string> = { œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ı: "i" }
const fold = (s: string) => s.toLowerCase().replace(/[œæßøłđı]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const plain = (s: string) => s.replace(/[ßøØłŁđĐıæÆœŒ]/g, (c) => ({ ß: "ss", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ı: "i", æ: "ae", Æ: "Ae", œ: "oe", Œ: "Oe" })[c]!).normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC")
const hash = (s: string) => createHash("sha256").update(`west ${s}`).digest()
const inOrder = <T>(list: T[], key: (x: T) => string) => list.map((x) => [hash(key(x)).toString("hex"), x] as const).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, x]) => x)
const pick = <T>(list: T[], key: string) => list[hash(`pick ${key}`)[0] % list.length]
// Only countries whose list is in capitals or English-style title case need this.
const title = (s: string) => s.toLowerCase().replace(/(^|[\s\-'’(])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase()).replace(/ (De|Del|La|Las|Los|El|Y|Da|Do|Dos)(?= )/g, (w) => w.toLowerCase())
type At = { lat: number; lng: number }
const km = (a: At, b: At) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const middle = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1]

// ---- The postcode file, one entry for each name in its district

type Post = At & { cc: string; code: string; name: string; a1: string; c1: string; a2: string; c2: string; a3: string; sure: string; known: boolean; tail: string }
const NOT_A_PLACE = /cedex|urbano|com indig|maltapost|hreppi$|estafeta|sector|\bkm\b|aeropuerto|fracc|unidad|parque|industrial|universi|ampliaci|conjunto|residencial|terminal|provincia|correo|zona|n[uú]mero|jardines|villas de|landgericht|gmbh|^rm of|county|counties|government|\d/i
const TAIL: Record<string, RegExp> = { CH: / [A-Z]{2}$/, LT: / (k|mstl|mst|vs)\.$/, DK: / [A-ZØ]{1,2}$/ }
const groups = new Map<string, { row: Omit<Post, "known">; at: At[] }>()
const byName = new Map<string, { at: At; admins: string; name: string }[]>()
const canadian: { name: string; c1: string; code: string; at: At }[] = []
const pushTo = <T>(map: Map<string, T[]>, key: string, value: T) => map.get(key)?.push(value) ?? map.set(key, [value])
for (const line of readFileSync(`${data}geonames-postcodes/allCountries.txt`, "utf8").trimEnd().split("\n")) {
  const [cc, code, given, a1, c1, a2, c2, a3, , latText, lngText, sure] = line.split("\t")
  const at = { lat: +latText, lng: +lngText }
  if (cc === "CA") {
    if (code[1] !== "0" && +sure >= 4) canadian.push({ name: given, c1, code, at })
    continue
  }
  if (!(+sure >= 4 || cc === "BR")) continue
  let name = cc === "BG" ? given.split(" / ")[0] : given
  const bracket = /^(.+) \((.+)\)$/.exec(name)
  if (bracket) name = fold(bracket[2]) === fold(a3) ? bracket[1] : ""
  const tail = (TAIL[cc] && TAIL[cc].exec(name)?.[0]) ?? ""
  if (tail) name = name.slice(0, -tail.length)
  if (name.length > 3 && name === name.toUpperCase()) name = title(name)
  if (!/^\p{L}[\p{L}\p{M}'’ .-]{2,34}$/u.test(name) || NOT_A_PLACE.test(name)) continue
  pushTo(byName, `${cc}|${fold(name)}`, { at, admins: fold(`${a1} ${a2} ${a3}`), name })
  const key = [cc, c1, a2, fold(name)].join("|")
  const group = groups.get(key) ?? groups.set(key, { row: { ...at, cc, code, name, a1: ["CO", "PE", "AR", "PA", "GT", "HN", "EC"].includes(cc) ? title(a1).replace("D.c.", "D.C.") : a1, c1, a2: a2 === a2.toUpperCase() ? title(a2) : a2, c2, a3, sure, tail }, at: [] }).get(key)!
  group.at.push(at)
}
const posts: Post[] = []
for (const { row, at } of groups.values()) {
  const centre = { lat: middle(at.map((p) => p.lat)), lng: middle(at.map((p) => p.lng)) }
  if (at.every((p) => km(p, centre) <= 15)) posts.push({ ...row, ...centre, known: false })
}

// ---- The searches written by hand: "<search> = <country> <name in the lists> [@ <region>]"

type Written = { group: string; kind: string; query: string; cc: string; name: string; region: string }
const written: Written[] = []
let heading = ["", ""]
for (const line of readFileSync(new URL("west-written.txt", import.meta.url), "utf8").split("\n")) {
  if (line.startsWith("# ")) heading = line.slice(2).split(" | ")
  else if (line) {
    const [query, target] = line.split(" = ")
    const [name, region = ""] = target.slice(3).split(" @ ")
    written.push({ group: heading[0], kind: heading[1], query, cc: target.slice(0, 2), name, region })
  }
}

// ---- Every settlement in GeoNames that shares a name with one of ours: to find namesakes, and as a fallback for the truth

type Settlement = At & { cc: string; c1: string; population: number; name: string; inTowns: boolean }
const towns = new Set<string>()
const townNames = new Map<string, At[]>()
for (const line of readFileSync(`${data}geonames/cities500.txt`, "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  towns.add(c[0])
  for (const name of new Set([c[1], c[2], ...c[3].split(",")].map(fold))) pushTo(townNames, `${c[8]}|${name}`, { lat: +c[4], lng: +c[5] })
}
for (const p of posts) p.known = (townNames.get(`${p.cc}|${fold(p.name)}`) ?? []).some((t) => km(t, p) <= KM)
const wanted = new Set([...posts.map((p) => `${p.cc}|${fold(p.name)}`), ...written.map((w) => `${w.cc}|${fold(w.name)}`)])
const settled = new Map<string, Settlement[]>()
const smallCanadian: Settlement[] = []
// These have no postcode file, so their villages come from GeoNames as well.
const NO_POSTCODES: Record<string, string> = { VE: "Venezuela", BO: "Bolivia", SV: "El Salvador", NI: "Nicaragua", CU: "Cuba", GR: "Ελλάδα" }
const GREEK = /^\p{Script=Greek}[\p{Script=Greek}\p{M} -]{3,24}$/u
const small: Settlement[] = []
for await (const line of createInterface({ input: createReadStream(`${data}geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (/^PPL(Q|W|H|CH)$/.test(c[7])) continue
  const s = { lat: +c[4], lng: +c[5], cc: c[8], c1: c[10], population: +c[14], name: c[1], inTowns: towns.has(c[0]) }
  if (s.cc === "CA") {
    for (const name of new Set([c[1], c[2], ...c[3].split(",")].map(fold))) pushTo(settled, `CA|${name}`, s)
    if (!s.inTowns && c[7] === "PPL") smallCanadian.push(s)
    continue
  }
  const names = new Set([c[1], c[2], ...c[3].split(",")].map(fold))
  if (NO_POSTCODES[s.cc]) {
    for (const name of names) pushTo(settled, `${s.cc}|${name}`, s)
    const name = s.cc === "GR" ? c[3].split(",").find((n) => GREEK.test(n)) : c[1]
    if (!s.inTowns && name && /^\p{L}[\p{L}\p{M}' .-]{3,24}$/u.test(name)) small.push({ ...s, name })
    continue
  }
  for (const name of names) if (wanted.has(`${s.cc}|${name}`)) pushTo(settled, `${s.cc}|${name}`, s)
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
/** Where the list is of municipalities, a point can be the middle of one, and some are larger than Belgium. Keep those near a settlement of that name. */
const nearItsTown = (p: Post) => !["BR", "CL", "CO"].includes(p.cc) || (settled.get(`${p.cc}|${fold(p.name)}`) ?? []).some((s) => km(s, p) <= 12)
const uniqueInCountry = (p: Post) => !namesakes(p.cc, p.name, p).length && !postNamesakes(p).length

// ---- Rows

const rows: Row[] = []
const queries = new Set<string>()
const taken = new Map<string, At[]>() // Each generated place is used once, and never if it's also in the written searches.
const dropped: Record<string, number> = {}
const drop = (why: string) => { dropped[why] = (dropped[why] ?? 0) + 1 }
const isTaken = (cc: string, at: At) => (taken.get(cc) ?? []).some((t) => km(t, at) < 3)
function add(row: Omit<Row, "km">) {
  if (queries.has(fold(row.query))) return drop("same words twice")
  queries.add(fold(row.query))
  if (!isTaken(row.country, row)) pushTo(taken, row.country, { lat: row.lat, lng: row.lng })
  rows.push({ group: row.group, country: row.country, kind: row.kind, query: row.query, lat: +row.lat.toFixed(4), lng: +row.lng.toFixed(4), km: KM, source: row.source })
}
const SURE: Record<string, string> = { "2": "postcodes, estimated", "4": "postcodes, matched to GeoNames", "5": "postcodes, own coordinates", "6": "postcodes, own coordinates" }

const regionNames = new Map(readFileSync(`${data}geonames/admin1CodesASCII.txt`, "utf8").trimEnd().split("\n").map((l) => [l.split("\t")[0], fold(`${l.split("\t")[1]} ${l.split("\t")[2]}`)] as const))
const resolved = new Map<string, (At & { source: string }) | string>()
function truthOf(w: Written) {
  const listed = (byName.get(`${w.cc}|${fold(w.name)}`) ?? []).filter((o) => !w.region || o.admins.includes(fold(w.region)))
  const centre = listed.length ? { lat: middle(listed.map((o) => o.at.lat)), lng: middle(listed.map((o) => o.at.lng)) } : undefined
  const post = centre && listed.filter((o) => km(o.at, centre) <= KM).length >= listed.length * 0.8 ? centre : undefined
  const all = (settled.get(`${w.cc}|${fold(w.name)}`) ?? []).filter((s) => !w.region || (regionNames.get(`${s.cc}.${s.c1}`) ?? "").includes(fold(w.region)))
  const [best, ...rest] = all.sort((a, b) => b.population - a.population || +(fold(b.name) === fold(w.name)) - +(fold(a.name) === fold(w.name)))
  const settlement = best && !rest.some((s) => km(s, best) > KM && s.population * 3 >= best.population) ? best : undefined
  // A village can have a city's name in the postcode file. The city is what people mean.
  const isCity = !!settlement && settlement.population >= 50_000
  if (post && settlement && km(post, settlement) > KM && !isCity) return "the two lists disagree"
  if (post && !settlement && best) return "several places of that name"
  if (isCity && post && km(post, settlement) > KM) return { lat: settlement.lat, lng: settlement.lng, source: "written by hand, place from GeoNames" }
  if (post) return { ...post, source: "written by hand, place from postcodes" }
  if (settlement) return { lat: settlement.lat, lng: settlement.lng, source: "written by hand, place from GeoNames" }
  return best ? "several places of that name" : "in neither list"
}
const problems: string[] = []
for (const w of written) {
  const key = `${w.cc}|${w.name}|${w.region}`
  const truth = resolved.get(key) ?? resolved.set(key, truthOf(w)).get(key)!
  if (typeof truth === "string") {
    drop(`written: ${truth}`)
    problems.push(`${w.query} = ${w.cc} ${w.name}: ${truth}`)
  } else add({ group: w.group, country: w.cc, kind: w.kind, query: w.query, ...truth })
}

type Form = (p: Post, n: number) => string
const LARGE = new Set(["FR", "DE", "IT", "ES", "GB", "PL"])
const TINY = new Set(["FO", "IS", "MT", "LU", "MK", "CY", "MD", "AL", "GP", "MQ", "GF", "PR", "HT", "DO"]) // Or with a list too thin to lean on.
function generate(group: string, kind: string, cap: number | Record<string, number>, from: (p: Post) => boolean, form: (p: Post) => Form[] | undefined) {
  const counts: Record<string, number> = {}
  for (const p of ordered) {
    const full = typeof cap === "number" ? cap : (cap[p.cc] ?? 0)
    const most = TINY.has(p.cc) ? Math.min(full, 3) : LARGE.has(p.cc) ? full * 2 : full
    if ((counts[p.cc] ?? 0) >= most || !from(p)) continue
    const forms = form(p)
    if (!forms || isTaken(p.cc, p)) continue
    const query = pick(forms, p.code + p.name)(p, 1 + (hash(p.name)[1] % 180))
    const [first, second] = query.split(/ ?[,(]/).map(fold)
    if (/undefined|\(\)|, ,|, $|de ,/.test(query) || (group === "europe" && first === second)) continue
    counts[p.cc] = (counts[p.cc] ?? 0) + 1
    add({ group, country: p.cc, kind, query, lat: p.lat, lng: p.lng, source: SURE[p.sure] })
  }
}
const ordered = inOrder(posts.filter(nearItsTown), (p) => `${p.cc} ${p.code} ${p.name}`)
console.log(`${posts.length} places in the postcode file, ${posts.length - ordered.length} in Brazil, Chile and Colombia left out as too far from a settlement of that name`)

// ---- How each country writes it

const bare = (s: string) => s.replace(/^(Provincia de(l)? |Departamento de(l| la)? |Depto de(l)? |Región de(l| la| los)? |Región |Cant[oó]n (de |du )?|Kanton |Cantone |Canton de |Qarku i |Okres |Politischer Bezirk |Province d[eu] |Bezirk |Powiat )/i, "").replace(/^\p{L}/u, (c) => c.toUpperCase())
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
const AR: Record<string, string> = { B: "Pcia. de Buenos Aires", X: "Córdoba", G: "Santiago del Estero", T: "Tucumán", E: "Entre Ríos", Q: "Neuquén", R: "Río Negro", V: "Tierra del Fuego" }
const DUTCH: Record<string, string> = { "11": "Zuid-Holland", "06": "Noord-Brabant", "03": "Gelderland", "07": "Noord-Holland", "10": "Zeeland" }
const UA: Record<string, string> = { "15": "Львівська", "07": "Харківська", "18": "Полтавська", "27": "Житомирська", "04": "Дніпропетровська", "23": "Вінницька", "21": "Сумська", "02": "Чернігівська", "09": "Хмельницька", "17": "Одеська", "12": "Київська", "24": "Волинська", "26": "Запорізька", "22": "Тернопільська", "19": "Рівненська", "10": "Кіровоградська", "16": "Миколаївська", "05": "Донецька", "01": "Черкаська", "06": "Івано-Франківська", "08": "Херсонська", "25": "Закарпатська", "14": "Луганська", "03": "Чернівецька" }
const BY: Record<string, string> = { "05": "Минская", "07": "Витебская", "02": "Гомельская", "01": "Брестская", "06": "Могилёвская", "03": "Гродненская" }
const russian = (s: string) => s.toLowerCase().replace(/^(\p{L})/u, (c) => c.toUpperCase()).replace(/-(\p{L})/gu, (c) => c.toUpperCase()).replace(/^(.+) республика$/, (whole, name) => (name.endsWith("ая") ? whole.replace("республика", "Республика") : `Республика ${name}`))
const mxState = (p: Post) => pick(MX[p.c1] ?? [p.a1], p.name)

const NAMED_COUNTRY: Record<string, string[]> = {
  MX: ["México", "Mexico"], BR: ["Brasil"], AR: ["Argentina"], CO: ["Colombia"], PE: ["Perú", "Peru"], CL: ["Chile"], UY: ["Uruguay"], EC: ["Ecuador"], PA: ["Panamá"], PY: ["Paraguay"], HN: ["Honduras"], GT: ["Guatemala"], CR: ["Costa Rica"], HT: ["Haïti", "Haiti"], DO: ["República Dominicana", "Rep. Dom."], PR: ["Puerto Rico"], GP: ["Guadeloupe"], MQ: ["Martinique"],
  FR: ["France"], DE: ["Deutschland"], IT: ["Italia"], ES: ["España"], PT: ["Portugal"], GB: ["UK", "United Kingdom"], IE: ["Ireland", "Éire"], NL: ["Nederland"], BE: ["België", "Belgique"], LU: ["Luxembourg"], CH: ["Schweiz", "Suisse"], AT: ["Österreich"], DK: ["Danmark"], SE: ["Sverige"], NO: ["Norge"], FI: ["Suomi"], IS: ["Ísland"], FO: ["Føroyar"],
  PL: ["Polska"], CZ: ["Česko", "Česká republika"], SK: ["Slovensko"], HU: ["Magyarország"], RO: ["România"], SI: ["Slovenija"], HR: ["Hrvatska"], RS: ["Srbija"], MK: ["Makedonija"], AL: ["Shqipëri"], EE: ["Eesti"], LV: ["Latvija"], LT: ["Lietuva"], MD: ["Moldova"], CY: ["Cyprus"], MT: ["Malta"], BG: ["България"], UA: ["Україна"], RU: ["Россия"], BY: ["Беларусь"],
}
const country = (p: Post) => pick(NAMED_COUNTRY[p.cc] ?? [""], p.name)

/** The place with its region, district or municipality, as its own country writes it. */
const WITH_REGION: Record<string, Form[]> = {
  MX: [(p) => `${p.name}, ${mxState(p)}`, (p) => `${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `${p.name}, Mpio. de ${p.a2}, ${mxState(p)}`, (p) => `${p.name.toUpperCase()}, ${mxState(p).toUpperCase()}, MÉXICO`],
  BR: [(p) => `${p.name}/${BR[p.c1]?.[0]}`, (p) => `${p.name} - ${BR[p.c1]?.[0]}`, (p) => `${p.name}, ${BR[p.c1]?.[1]}`, (p) => `${p.name} ${BR[p.c1]?.[0]} Brasil`, (p) => `${p.name.toUpperCase()}-${BR[p.c1]?.[0]}`, (p) => `Prefeitura Municipal de ${p.name} - ${BR[p.c1]?.[0]}`],
  AR: [(p) => `${p.name}, ${AR[p.c1] ?? p.a1}`, (p) => `${p.name}, ${AR[p.c1] ?? p.a1}, Argentina`, (p) => `${p.name} (${AR[p.c1] ?? p.a1})`, (p) => `${p.name}, Prov. de ${(AR[p.c1] ?? p.a1).replace("Pcia. de ", "")}`],
  CO: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name} - ${p.a1}`, (p) => `${p.name} (${p.a1})`, (p) => `Municipio de ${p.name}, ${p.a1}, Colombia`],
  PE: [(p) => `${p.name}, ${p.a2}, ${p.a1}`, (p) => `${p.name} - ${p.a3} - ${p.a2} - ${p.a1}`, (p) => `${p.name}, ${p.a1}, Perú`, (p) => `C.P. ${p.name}, distrito de ${p.a3}, ${p.a1}`],
  CL: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, ${bare(p.a1)}, Chile`, (p) => `Comuna de ${p.name}, ${bare(p.a1)}`],
  UY: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, Depto. de ${p.a1}, Uruguay`],
  EC: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, ${p.a2}, ${p.a1}, Ecuador`, (p) => `Parroquia ${p.name}, ${p.a1}`],
  PA: [(p) => `${p.name}, ${p.a1}, Panamá`, (p) => `${p.name}, distrito de ${p.a2}, ${p.a1}`],
  PY: [(p) => `${p.name}, ${bare(p.a2)}, Paraguay`, (p) => `${p.name}, ${bare(p.a1)}, Paraguay`],
  GT: [(p) => `${p.name}, ${bare(p.a1)}`, (p) => `${p.name}, ${bare(p.a1)}, Guatemala, C.A.`],
  HN: [(p) => `${p.name}, ${p.a1}, Honduras`],
  CR: [(p) => `${p.name}, ${p.a2}, ${bare(p.a1)}`, (p) => `${p.name} de ${p.a2}, Costa Rica`, (p) => `${bare(p.a1)}, ${p.a2}, ${p.name}`],
  HT: [(p) => `${p.name}, ${p.a1}, Haïti`, (p) => `${p.name}, ${p.a1}, Haiti`],
  DO: [(p) => `${p.name}, Rep. Dom.`, (p) => `${p.name}, RD`],
  PR: [(p) => `${p.name} PR`, (p) => `${p.name}, P.R. ${p.code}`],
  GP: [(p) => `${p.name} (971)`], MQ: [(p) => `${p.name} (972)`], GF: [(p) => `${p.name}, Guyane`],
  FR: [(p) => `${p.name} (${p.c2})`, (p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a2})`],
  DE: [(p) => `${p.name} (${p.a3.replace(/^Landkreis /, "Lkr. ")})`, (p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, ${p.a3}`],
  AT: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name} (Bez. ${bare(p.a2)})`],
  CH: [(p) => `${p.name} ${p.c1}`, (p) => `${p.name} (${p.c1})`, (p) => `${p.name}, ${bare(p.a1)}`],
  IT: [(p) => `${p.name} (${p.c2})`, (p) => `${p.name}, prov. di ${p.a2}`, (p) => `${p.name} ${p.c2}`],
  ES: [(p) => `${p.name} (${p.a2})`, (p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a3})`],
  PT: [(p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a2}), ${p.a1}`],
  GB: [(p) => `${p.name}, ${p.a2}`, (p) => `${p.name} (${p.a2})`, (p) => `${p.name}, nr ${p.code}, ${p.a2}`],
  NL: [(p) => `${p.name} (${DUTCH[p.c1] ?? p.a1})`, (p) => `${p.name}, gem. ${p.a2.replace(/^Gemeente | Municipality$/g, "")}`],
  BE: [(p) => `${p.name} (${bare(p.a2)})`, (p) => `${p.name}, ${bare(p.a2)}`],
  LU: [(p) => `${p.name} (${p.a2})`],
  PL: [(p) => `${p.name} (${p.a2})`, (p) => `${p.name}, gm. ${p.a3.replace(/^Gmina /, "")}`, (p) => `${p.name}, pow. ${bare(p.a2)}`],
  CZ: [(p) => `${p.name} (okres ${p.a2})`, (p) => `${p.name}, okr. ${p.a2}`, (p) => `${p.name}, ${p.a1}`],
  SK: [(p) => `${p.name}, okres ${bare(p.a2)}`, (p) => `${p.name} (okr. ${bare(p.a2)})`],
  HU: [(p) => `${p.name}, ${p.a1} megye`, (p) => `${p.name} (${p.a1})`],
  RO: [(p) => `${p.name}, jud. ${p.a1}`, (p) => `comuna ${p.name}, județul ${p.a1}`],
  HR: [(p) => `${p.name}, ${p.a1} županija`, (p) => `${p.name} (${p.a3})`],
  SE: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name}, ${p.a1}s län`], NO: [(p) => `${p.name}, ${p.a1}`, (p) => `${p.name} i ${p.a2}`],
  FI: [(p) => `${p.name}, ${p.a3}`, (p) => `${p.name} (${p.a3})`], DK: [(p) => `${p.name}, ${p.a2.replace(" Kommune", "")}`],
  EE: [(p) => `${p.name}, ${p.a2}, ${p.a1}`, (p) => `${p.name}, ${p.a1}`], LV: [(p) => `${p.name}, ${p.a2}, ${p.a1}`, (p) => `${p.name}, ${p.a1}`],
  LT: [(p) => `${p.name}${p.tail}, ${p.a2}`], AL: [(p) => `${p.name}, ${p.a2}`, (p) => `${p.name}, ${bare(p.a1)}, Shqipëri`], MD: [(p) => `${p.name}, ${/\./.test(p.a1) ? "" : `r-nul ${p.a1}, `}Moldova`], CY: [(p) => `${p.name}, ${p.a1}, Cyprus`],
  BG: [(p) => `с. ${p.name}, обл. ${p.a1.split(" / ")[0]}`, (p) => `${p.name}, община ${p.a2.split(" / ")[0]}`, (p) => `${p.name}, България`],
  UA: [(p) => `${p.name}, ${UA[p.c1]} обл.`, (p) => `с. ${p.name}, ${UA[p.c1]} область`, (p) => `${p.name} (${UA[p.c1]} область)`],
  RU: [(p) => `${p.name}, ${russian(p.a1)}`, (p) => `${p.name}, ${russian(p.a2)}, ${russian(p.a1)}`, (p) => `${p.name} (${russian(p.a1)})`],
  BY: [(p) => `${p.name}, ${BY[p.c1]} область`, (p) => `д. ${p.name}, ${BY[p.c1]} обл., Беларусь`],
}
const NO_REGION = new Set(["SI", "RS", "MK", "IS", "FO", "DO", "MT"]) // The file names no region for these.
const PREFIX: Record<string, string> = { DE: "D-", FR: "F-", AT: "A-", CH: "CH-", BE: "B-", IT: "I-", ES: "E-", SE: "SE-", FI: "FIN-", CZ: "CZ-", PL: "PL-", HU: "H-", HR: "HR-", SI: "SI-", RO: "RO-", BG: "BG-", DK: "DK-", NO: "NO-", SK: "SK-", PT: "P-" }
const letters = (p: Post) => ["AB", "CD", "EK", "GH", "JX", "LP"][hash(p.name)[2] % 6]
const POSTCODE: Form[] = [(p) => `${p.code} ${p.name}`, (p) => (PREFIX[p.cc] ? `${PREFIX[p.cc]}${p.code} ${p.name}` : `${p.code} ${p.name}`), (p) => `${p.code} ${p.name}, ${country(p)}`]
const ADDRESS: Record<string, Form> = {
  FR: (p, n) => `${n} rue de l'Église, ${p.code} ${p.name}`, DE: (p, n) => `Hauptstr. ${n}, ${p.code} ${p.name}`, AT: (p, n) => `Dorfstraße ${n}, ${p.code} ${p.name}`, CH: (p, n) => (/Canton /.test(p.a1) ? `Rue du Village ${n}, ${p.code} ${p.name}` : `Dorfstrasse ${n}, ${p.code} ${p.name}`),
  IT: (p, n) => `Via Roma ${n}, ${p.code} ${p.name} (${p.c2})`, ES: (p, n) => `C/ Mayor, ${n}, ${p.code} ${p.name} (${p.a2})`, PT: (p, n) => `Rua da Igreja, ${n}, ${p.code} ${p.name}`, NL: (p, n) => `Dorpsstraat ${n}, ${p.code} ${letters(p)} ${p.name}`,
  BE: (p, n) => (/Fl|Vl/.test(p.a1) ? `Kerkstraat ${n}, ${p.code} ${p.name}` : `Rue de l'Église ${n}, ${p.code} ${p.name}`), GB: (p, n) => `${n} High Street, ${p.name}, ${p.a2}, ${p.code} ${1 + (n % 9)}${letters(p)}`,
  PL: (p, n) => `${p.name} ${n}, ${p.code} ${p.a3.replace(/^Gmina /, "")}`, CZ: (p, n) => `${p.name} ${n}, ${p.code}`, SK: (p, n) => `${p.name} ${n}, ${p.code} ${p.name}`, HU: (p, n) => `${p.code} ${p.name}, Kossuth Lajos utca ${n}.`,
  RO: (p, n) => `Str. Principală nr. ${n}, ${p.name}, jud. ${p.a1}, ${p.code}`, SE: (p, n) => `Storgatan ${n}, ${p.code} ${p.name}`, NO: (p, n) => `Storgata ${n}, ${p.code} ${p.name}`, DK: (p, n) => `Hovedgaden ${n}, ${p.code} ${p.name}`, FI: (p, n) => `Koulutie ${n}, ${p.code} ${p.name}`,
  HR: (p, n) => `${p.name} ${n}, ${p.code} ${p.a3}`, EE: (p) => `${p.name}, ${p.a2}, ${p.code} ${p.a1}`, LV: (p, n) => `"Kalniņi", ${p.name}, ${p.a2}, ${p.a1}, ${p.code}`, BG: (p, n) => `ул. "Васил Левски" ${n}, ${p.code} ${p.name}`,
  UA: (p, n) => `вул. Шевченка, ${n}, с. ${p.name}, ${UA[p.c1]} обл., ${p.code}`, RU: (p, n) => `${p.code}, ${russian(p.a1)}, ${p.name}, ул. Ленина, д. ${n}`, LU: (p, n) => `${n}, rue Principale, ${p.code} ${p.name}`, SI: (p, n) => `${p.name} ${n}, ${p.code} ${p.name}`,
  MX: (p, n) => `Calle Hidalgo ${n}, ${p.name}, C.P. ${p.code}, ${p.a2}, ${mxState(p)}`, BR: (p, n) => `Rua XV de Novembro, ${n} - Centro, ${p.name} - ${BR[p.c1]?.[0]}, ${p.code}`, AR: (p, n) => `San Martín ${n * 10}, (${p.code}) ${p.name}, ${AR[p.c1] ?? p.a1}`,
  CO: (p, n) => `Cra. ${1 + (n % 30)} # ${1 + (n % 90)}-${10 + (n % 80)}, ${p.name}, ${p.a1}`, PE: (p, n) => `Jr. Grau ${n * 3}, ${p.name}, ${p.a2}, ${p.a1}`, CL: (p, n) => `Arturo Prat ${n * 5}, ${p.name}, ${p.a1}`, UY: (p, n) => `Artigas ${n * 7}, ${p.code} ${p.name}, ${p.a1}`,
  EC: (p) => `Av. Bolívar y Sucre, ${p.name}, ${p.a1}`, GT: (p, n) => `${1 + (n % 9)}a. Calle ${1 + (n % 12)}-${10 + (n % 80)} Zona 1, ${p.name}, ${bare(p.a1)}`, CR: (p, n) => `${n + 50} m norte de la iglesia, ${p.name}, ${p.a2}, ${bare(p.a1)}`, PY: (p) => `Avda. Mcal. López c/ 14 de Mayo, ${p.name}, ${bare(p.a1)}`,
}

const LATIN = new Set(["MX", "BR", "AR", "CO", "PE", "CL", "UY", "EC", "PA", "PY", "HN", "GT", "CR", "HT", "DO", "PR", "GP", "MQ", "GF"])
const CYRILLIC = new Set(["BG", "UA", "RU", "BY"])
const isEurope = (p: Post) => !!NAMED_COUNTRY[p.cc] && !LATIN.has(p.cc)
const settledBy = (p: Post) => (NO_REGION.has(p.cc) ? uniqueInCountry(p) : uniqueInRegion(p))
const withRegion = (p: Post) => WITH_REGION[p.cc] ?? (NO_REGION.has(p.cc) ? [(q: Post) => `${q.name}, ${country(q)}`] : undefined)
const hasAccent = (p: Post) => plain(p.name) !== p.name
const latinCaps = (big: number, rest: number) => Object.fromEntries([...LATIN].map((cc) => [cc, ["MX", "BR", "AR", "CO", "PE"].includes(cc) ? big : rest]))
const clueOnly = (p: Post) => new Set(namesakes(p.cc, p.name, p).filter((s) => s.c1 !== regionOf(p)).map((s) => s.c1)).size >= 2 && settledBy(p)

// Scarce kinds first, since every place is used once.
generate("latin-america", "shared name, only the state tells", { MX: 25, BR: 25, AR: 20, CO: 20, PE: 20, EC: 8, CL: 6, GT: 6, PA: 6, CR: 6 }, clueOnly, (p) => WITH_REGION[p.cc].slice(0, p.cc === "PE" ? 1 : 2))
generate("latin-america", "Mexican colonia or locality with its municipality", { MX: 70 }, (p) => p.a2 !== "" && fold(p.a2) !== fold(p.name) && uniqueInRegion(p), () => [(p) => `Col. ${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `${p.name}, ${p.a2}, ${mxState(p)}`, (p) => `Colonia ${p.name}, ${p.code} ${p.a2}, ${mxState(p)}`])
generate("latin-america", "Brazilian town with its state", { BR: 90 }, settledBy, () => WITH_REGION.BR)
generate("latin-america", "accents left out", latinCaps(14, 4), (p) => hasAccent(p) && settledBy(p), (p) => withRegion(p)?.map((form) => (q: Post, n: number) => plain(form(q, n))))
generate("latin-america", "town with its state", latinCaps(16, 8), (p) => p.cc !== "BR" && p.known && settledBy(p), withRegion)
generate("latin-america", "village with its state", latinCaps(26, 10), (p) => !p.known && settledBy(p), withRegion)
generate("latin-america", "street address", latinCaps(14, 6), settledBy, (p) => (ADDRESS[p.cc] ? [ADDRESS[p.cc]] : undefined))

generate("europe", "Cyrillic, with its region", { UA: 24, RU: 24, BY: 14, BG: 24 }, settledBy, withRegion)
const notCyrillic = (p: Post) => isEurope(p) && !CYRILLIC.has(p.cc)
generate("europe", "accents left out", 4, (p) => notCyrillic(p) && hasAccent(p) && settledBy(p), (p) => withRegion(p)?.map((form) => (q: Post, n: number) => plain(form(q, n))))
generate("europe", "town and country in its own language", 5, (p) => notCyrillic(p) && p.known && uniqueInCountry(p), () => [(p) => `${p.name} ${country(p)}`, (p) => `${p.name}, ${country(p)}`])
generate("europe", "town with its district or region", 5, (p) => notCyrillic(p) && p.known && settledBy(p), withRegion)
generate("europe", "village with its district or region", 8, (p) => notCyrillic(p) && !p.known && settledBy(p), withRegion)
generate("europe", "postcode and town", 6, (p) => notCyrillic(p) && !["GB", "IE", "MT", "CY", "AL", "MD"].includes(p.cc), () => POSTCODE)
generate("europe", "street address", 5, (p) => isEurope(p), (p) => (ADDRESS[p.cc] ? [ADDRESS[p.cc]] : undefined))

const regionNamed = new Map(readFileSync(`${data}geonames/admin1CodesASCII.txt`, "utf8").trimEnd().split("\n").map((l) => [l.split("\t")[0], l.split("\t")[1].replace(/ (Department|Province|State)$/, "")] as const))
const smallCounts: Record<string, number> = {}
for (const s of inOrder(small, (s) => `${s.cc} ${s.name} ${s.lat}`)) {
  const greek = s.cc === "GR"
  const region = regionNamed.get(`${s.cc}.${s.c1}`)
  if ((smallCounts[s.cc] ?? 0) >= (greek ? 50 : 14) || !region || isTaken(s.cc, s) || namesakes(s.cc, s.name, s).some((o) => greek || o.c1 === s.c1)) continue
  smallCounts[s.cc] = (smallCounts[s.cc] ?? 0) + 1
  const land = NO_POSTCODES[s.cc]
  const forms = greek ? [`${s.name}, ${land}`, `${s.name} ${land}`] : s.cc === "VE" ? [`${s.name}, Edo. ${region}`, `${s.name}, estado ${region}, ${land}`] : [`${s.name}, ${region}, ${land}`, `${s.name}, ${region}`]
  add({ group: greek ? "europe" : "latin-america", country: s.cc, kind: greek ? "Greek village and the country, in Greek" : "village with its state, no postcode list", query: pick(forms, s.name), lat: s.lat, lng: s.lng, source: "GeoNames' full list" })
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
    if (count === cap) break
    if (isTaken("CA", c.at) || queries.has(fold(c.name)) || canadaRivals(c.city || c.name, c.c1, c.at)) continue
    count++
    queries.add(fold(c.name))
    add({ group: "canada", country: "CA", kind, query: pick(forms(c), c.name), lat: c.at.lat, lng: c.at.lng, source })
  }
}
const P = (c: Canadian) => PROVINCE[c.c1]
const fromPost = "postcodes, matched or own coordinates"
canada("neighbourhood and city", 90, parts, fromPost, (c) => [`${c.name}, ${c.city}`, `${c.name}, ${c.city} ${c.c1}`, `${c.name}, ${c.city}, ${P(c).long}`, `${c.city} - ${c.name}`])
canada("town in Québec or New Brunswick, in French", 60, plainTowns.filter((c) => c.c1 === "QC" || c.c1 === "NB"), fromPost, (c) => [`${c.name} (${P(c).fr})`, `${c.name}, ${P(c).frShort}`, `${c.name} (${P(c).frShort})`, `Ville de ${c.name}, ${P(c).fr}`, `${c.name.replace(/^Sainte-/, "Ste-").replace(/^Saint-/, "St-")}, ${P(c).fr}, Canada`])
canada("address with its postal code", 70, plainTowns, fromPost, (c) => (c.c1 === "QC" ? [`${1 + hash(c.name)[6]}, rue Principale, ${c.name} (Québec) ${ends(c.code, c.name)}`, `C.P. ${1 + hash(c.name)[6]}, ${c.name} QC ${ends(c.code, c.name)}`] : [`${1 + hash(c.name)[6]} Main St, ${c.name}, ${c.c1} ${ends(c.code, c.name)}`, `PO Box ${1 + hash(c.name)[6]}, ${c.name} ${c.c1}  ${ends(c.code, c.name)}`]))
canada("town with its province", 100, plainTowns, fromPost, (c) => [`${c.name} ${c.c1}`, `${c.name}, ${c.c1}`, `${c.name}, ${P(c).old}`, `${c.name}, ${P(c).long}`, `${c.name}, ${c.c1}, Canada`, `${c.name.toUpperCase()} ${c.c1}`])
const provinceOf = new Map(Object.entries(PROVINCE).map(([short, p]) => [p.code, short]))
canada("small community with its province", 110, smallCanadian.filter((s) => provinceOf.has(s.c1) && /^\p{L}[\p{L}'’ .-]{3,28}$/u.test(s.name)).map((s) => ({ name: s.name, city: "", c1: provinceOf.get(s.c1)!, code: "", at: s })), "GeoNames' full list", (c) => [`${c.name} ${c.c1}`, `${c.name}, ${c.c1}`, `${c.name}, ${P(c).old}`, `${c.name}, ${P(c).long}`, `${c.name}, ${P(c).long}, Canada`])

// ---- Checks, then the file

for (const group of ["canada", "latin-america", "europe"]) if (rows.filter((r) => r.group === group).length < 400) throw Error(`too few searches for ${group}`)
if (new Set(rows.filter((r) => r.group === "europe").map((r) => r.country)).size < 25) throw Error("too few European countries")
if (rows.some((r) => !(Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) || !r.query.trim())) throw Error("broken row")
mkdirSync(`${data}regions/west`, { recursive: true })
writeFileSync(`${data}regions/west/west.jsonl`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n")

const tuning = rows.filter((r) => !isHeld(r))
const kinds = [...new Set(rows.map((r) => `${r.group} | ${r.kind}`))]
console.table(Object.fromEntries(kinds.map((k) => {
  const of = rows.filter((r) => `${r.group} | ${r.kind}` === k)
  return [k, { all: of.length, tuning: of.filter((r) => !isHeld(r)).length, countries: new Set(of.map((r) => r.country)).size }]
})))
console.log(rows.length, "rows,", tuning.length, "tuning.", dropped)
const tally = (key: (r: Row) => string) => Object.fromEntries([...new Set(rows.map(key))].sort().map((k) => [k, rows.filter((r) => key(r) === k).length]))
console.log(tally((r) => `${r.group}: ${r.source}`), tally((r) => `${r.group} ${r.country}`))
console.log(`\nWritten by hand and left out\n  ${problems.join("\n  ")}`)
if (process.argv.includes("--examples")) for (const k of kinds) console.log(`\n${k}\n  ${tuning.filter((r) => `${r.group} | ${r.kind}` === k).slice(-14).map((r) => `${r.query}  -> ${r.country} ${r.lat},${r.lng}`).join("\n  ")}`)
