// Writes work/tuning.jsonl and work/held.jsonl. Everything is picked by hashes, so a second run gives the same files.
// Needs data/outside/full, data/geonames-postcodes and data/geonames.
import { createHash } from "node:crypto"
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename } from "node:path"
import { distanceKm, loadPlaces, loadRegions } from "../../../bench/places.ts"
import { countries, csvRows, data, fold, hash, isHeld, loadCodes, population, squeeze, work, type Case, type Entry, type Point, type Use } from "./files.ts"

const CODES_PER_COUNTRY = 24
const halves: Record<"tuning" | "held", Case[]> = { tuning: [], held: [] }
const seen = new Set<string>()
function add(held: boolean, c: Case) {
  const id = JSON.stringify([c.kind, fold(c.text), c.options])
  if (seen.has(id)) return
  seen.add(id)
  halves[held ? "held" : "tuning"].push(c)
}
const codes = loadCodes()
/** Whether the file's own rows for this code lie where the test says. */
const inFile = ({ country, points }: Use, code: string) => {
  const entry = codes.get(country)?.get(keyFor(country, code))
  return !!entry && (!points.length || entry.points.some((p) => points.some((q) => distanceKm(...p, ...q) <= 25)))
}

const NAMES: Record<string, string> = { known: "well-known code, typed by hand", beside: "real code beside other numbers" }

// Part 1: addresses that others wrote down, with their own coordinates or town.

const regions = loadRegions()
const byName = new Map<string, Point[]>()
const nameKey = (country: string, name: string) => `${country}|${fold(name).replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte")}`
for (const p of loadPlaces()) for (const name of new Set([p.name, ...p.aliases])) {
  const key = nameKey(p.country, name)
  byName.get(key)?.push([p.lat, p.lng]) ?? byName.set(key, [[p.lat, p.lng]])
}

/** The last one, because a house or post box number can look the same: "BP 40009 59180 Cappelle-la-Grande". */
const lastMatch = (pattern: RegExp, text: string) => [...text.matchAll(new RegExp(pattern, `${pattern.flags}g`))].at(-1)
type Address = { text: string; code: string; at: [number, number]; country: string; town?: string; point?: Point; held: boolean; alone?: Case["options"]
  /** The point came from the lat and lon columns, which are meant as the middle of the search. */
  pointBeside?: boolean }
const addresses: Address[] = []
const tests = `${data}/outside/full/geocoder-tester/geocoder_tester/world`
const from: Record<string, number> = {}
const took = (file: string) => (from[file] = (from[file] ?? 0) + 1)

// The regional French files ask for each address three ways: with its town, with its postcode, and bare beside its own coordinates.
for (const file of globSync("france/*/test_addresses.csv", { cwd: tests }).sort()) {
  const groups = new Map<string, { codes: Set<string>; points: Point[]; towns: Set<string>; queries: string[] }>()
  for (const row of csvRows(`${tests}/${file}`)) {
    const label = `${row.expected_housenumber} ${row.expected_street}`
    if (!row.expected_housenumber || !row.expected_street || !row.query.startsWith(label)) continue
    const group = groups.get(label) ?? groups.set(label, { codes: new Set(), points: [], towns: new Set(), queries: [] }).get(label)!
    group.queries.push(row.query)
    const rest = row.query.slice(label.length).trim()
    if (row.expected_postcode) group.codes.add(row.expected_postcode)
    if (/^\d{5}$/.test(rest)) group.codes.add(rest)
    if (row.expected_city) group.towns.add(row.expected_city)
    if (row.lat) group.points.push([+row.lat, +row.lon])
  }
  for (const [label, g] of groups) {
    if (g.codes.size !== 1 || g.towns.size !== 1 || g.points.length !== 1) continue
    const [code] = g.codes, [town] = g.towns
    const lead = `${label}${hash(label) % 2 ? "," : ""} `
    took(file)
    addresses.push({ text: `${lead}${code} ${town}`, code, at: [lead.length, lead.length + 5], country: "FR", town, point: g.points[0], pointBeside: true, held: g.queries.some(isHeld) })
  }
}

// These hold whole addresses as people typed them. BP, CS and TSA are post boxes.
const FIVE = /(?<!\b(?:BP|CS|TSA) ?)(?<!\d)\d{5}(?!\d)/i
const typed: [string, string, RegExp][] = [
  ["france/nordpasdecalais/test_p*_addresses.csv", "FR", FIVE],
  ["france/iledefrance/test_public_culture_buildings.csv", "FR", FIVE],
  ["france/**/test_from_user_input.csv", "FR", FIVE],
  ["germany/*.csv", "DE", FIVE],
  ["italy/*.csv", "IT", FIVE],
  ["netherlands/*.csv", "NL", /\b\d{4} ?[A-Z]{2}\b/i],
]
for (const [glob, country, pattern] of typed)
  for (const file of globSync(glob, { cwd: tests }).sort())
    for (const row of csvRows(`${tests}/${file}`)) {
      const found = lastMatch(pattern, row.query)
      const [lat, lng] = (row.expected_coordinate ?? "").split(",").map(Number)
      if (!found || !(row.expected_city || lng)) continue
      took(file)
      addresses.push({
        text: row.query, code: found[0], at: [found.index, found.index + found[0].length], country,
        town: row.expected_city || undefined, point: lng ? [lat, lng] : undefined, held: isHeld(row.query),
      })
    }

/** Two whose town we would place wrongly: cities500 has only the Dysart in Queensland, and this Saint-Sauveur is now part of Bressuire. */
const MISPLACED = /Dysart, TAS|79300 SAINT SAUVEUR/
const iso2 = new Map(countries.flatMap((c) => [[c.iso3, c.code], [c.code, c.code]]))
const WRITTEN: Record<string, RegExp> = {
  US: /(?<!\d)\d{5}(?!\d)/, FR: /(?<!\d)\d{5}(?!\d)/, DE: /(?<!\d)\d{5}(?!\d)/, ES: /(?<!\d)\d{5}(?!\d)/, MX: /(?<!\d)\d{5}(?!\d)/, IT: /(?<!\d)\d{5}(?!\d)/, KR: /(?<!\d)\d{5}(?!\d)/,
  BR: /\d{5}-\d{3}/, RU: /(?<!\d)\d{6}(?!\d)/, AU: /(?<!\d)\d{4}(?!\d)/, CA: /[A-Z]\d[A-Z] ?\d[A-Z]\d/i, GB: /\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/i, NL: /\b\d{4} ?[A-Z]{2}\b/i,
  JP: /\d{3}-\d{4}/, SG: /(?<!\d)\d{6}(?!\d)/, IN: /(?<!\d)\d{6}(?!\d)/, NZ: /(?<!\d)\d{4}(?!\d)/, AT: /(?<!\d)\d{4}(?!\d)/, CH: /(?<!\d)\d{4}(?!\d)/, BE: /(?<!\d)\d{4}(?!\d)/, DK: /(?<!\d)\d{4}(?!\d)/, NO: /(?<!\d)\d{4}(?!\d)/, PT: /\d{4}-\d{3}/,
}
for (const file of globSync("*.json", { cwd: `${data}/outside/full/pelias/test_cases` }).sort()) {
  if (/^autocomplete/.test(file) && file !== "autocomplete_postalcodes.json") continue
  for (const test of JSON.parse(readFileSync(`${data}/outside/full/pelias/test_cases/${file}`, "utf8")).tests ?? []) {
    const text: string | undefined = test.in?.text ?? (Object.keys(test.in ?? {}).join() === "postalcode" ? test.in.postalcode : undefined)
    const want = test.expected?.properties?.[0]
    if (!text || !want || typeof want !== "object" || MISPLACED.test(text)) continue
    const country = iso2.get(want.country_a) ?? iso2.get(test.in["boundary.country"]) ?? (regions.size && [...regions].find(([, name]) => name === want.region)?.[0].slice(0, 2))
    const spaced = want.postalcode && new RegExp([...squeeze(want.postalcode)].join("[ -]?"), "i").exec(text)
    const found = spaced || (country && WRITTEN[country] && lastMatch(WRITTEN[country], text))
    // Half-typed codes such as 9021 are another job, and so are searches for a code that isn't in the text.
    if (!country || !found || (want.postalcode && !spaced)) continue
    // A number that opens an address is the house, unless the test names it as the postcode.
    if (!spaced && found.index === 0 && found[0].length < text.trim().length) continue
    const [lng, lat] = test.expected.coordinates?.flat() ?? []
    const alone = found[0].length === text.trim().length
    const near = test.in["focus.point.lat"] !== undefined ? { lat: +test.in["focus.point.lat"], lng: +test.in["focus.point.lon"] } : undefined
    const limit = iso2.get(test.in["boundary.country"])
    took(`pelias/${file}`)
    addresses.push({
      text, code: found[0], at: [found.index, found.index + found[0].length], country,
      town: want.locality ?? want.localadmin, point: lat !== undefined ? [+lat, +lng] : undefined, held: isHeld(text),
      alone: alone ? { ...(limit && { country: limit }), ...(near && { near }) } : undefined,
    })
  }
}

/** The outward part, or a Canadian code's first three characters, is all the file can place, so reading only that much is right too. */
function coreOf(country: string, code: string): number {
  if (["GB", "GG", "JE", "IM"].includes(country)) return code.length > 4 ? code.slice(0, -3).trimEnd().length : code.length
  return ({ CA: 3, IE: 3, MT: 3, NL: 4, US: 5 } as Record<string, number>)[country] ?? code.length
}
const agreement: number[] = []
const agreementBeside: number[] = []
let unplaced = 0
const doneAlone = new Set<string>()
for (const a of addresses) {
  const known = a.town ? byName.get(nameKey(a.country, a.town)) ?? [] : []
  if (a.point && known.length) (a.pointBeside ? agreementBeside : agreement).push(Math.min(...known.map((p) => distanceKm(...a.point!, ...p))))
  // Without coordinates, any town of that name in the country has to do. Without either, only the country is checked.
  const points = a.point ? [a.point] : known
  if (!points.length) unplaced++
  const use: Use = { country: a.country, points, names: a.town ? [a.town] : [] }
  const where = a.country === "FR" ? "France" : "elsewhere"
  const spans = (from: number): Pick<Case, "core" | "outer" | "inFile"> => ({ inFile: inFile(use, a.code), core: [from, from + coreOf(a.country, a.code)], outer: [Math.max(0, from - 5), from + a.code.length] })
  if (a.alone) {
    add(a.held, { kind: NAMES.known, text: a.text, options: a.alone, uses: [use], accept: "first", ...spans(a.at[0]) })
    continue
  }
  add(a.held, { kind: `full address, ${where}`, text: a.text, uses: [use], accept: "first", ...spans(a.at[0]) })
  // One case per code, and per code and town: Lille's code would otherwise be asked dozens of times.
  const once = (key: string) => !doneAlone.has(key) && !!doneAlone.add(key)
  if (once(`${a.held}|${a.country}|${squeeze(a.code)}`))
    add(a.held, { kind: `address's code alone, country given, ${where}`, text: a.code, options: { country: a.country }, uses: [use], accept: "first", ...spans(0) })
  if (a.town && once(`${a.held}|${a.country}|${squeeze(a.code)}|${fold(a.town)}`)) {
    const townFirst = ["GB", "US", "CA", "AU", "RU"].includes(a.country) || hash(a.text) % 2 === 0
    const text = townFirst ? `${a.town} ${a.code}` : `${a.code} ${a.town}`
    add(a.held, { kind: `code and town, ${where}`, text, uses: [use], accept: "first", ...spans(text.indexOf(a.code)) })
  }
}

// Part 2: codes from the file itself, as people write them.

const PREFIX: Record<string, string[]> = {
  DE: ["D-", "DE-"], AT: ["A-", "AT-"], CH: ["CH-"], LI: ["FL-", "LI-"], FR: ["F-", "FR-"], BE: ["B-", "BE-"], IT: ["I-", "IT-"], ES: ["E-", "ES-"], DK: ["DK-"], SE: ["S-", "SE-"], NO: ["N-", "NO-"],
  FI: ["FI-", "FIN-"], NL: ["NL-"], PL: ["PL-"], CZ: ["CZ-"], SK: ["SK-"], SI: ["SI-"], HR: ["HR-"], HU: ["H-", "HU-"], RO: ["RO-"], BG: ["BG-"], PT: ["P-", "PT-"], LT: ["LT-"], EE: ["EE-"], CY: ["CY-"],
  LV: ["LV-"], LU: ["L-", "LU-"], MD: ["MD-", "MD "], AZ: ["AZ", "AZ "], AD: ["AD"], AI: ["AI-", "AI"], HT: ["HT"], UA: ["UA-"], RS: ["RS-"], MC: ["MC-"], SM: ["SM-"],
}
/** Words put before a code, and the countries that use them. */
const WORD: Record<string, [string, string[]]> = {
  DE: ["PLZ ", ["DE", "AT", "CH", "LI"]], AT: ["PLZ ", ["DE", "AT", "CH", "LI"]], CH: ["PLZ: ", ["DE", "AT", "CH", "LI"]], IT: ["CAP ", ["IT", "SM", "VA"]], BR: ["CEP ", ["BR"]], US: ["ZIP ", ["US", "PR", "GU", "VI", "AS", "MP"]],
  MX: ["C.P. ", ["MX", "ES", "AR", "CR", "GT", "DO", "PE", "UY", "PY", "EC", "HN", "PA"]], ES: ["CP ", ["ES", "FR", "MX", "AR"]], IN: ["PIN ", ["IN"]], JP: ["〒", ["JP"]], KR: ["우편번호 ", ["KR"]], CN: ["邮编", ["CN"]], RU: ["индекс ", ["RU", "BY"]],
  UA: ["індекс ", ["UA"]], CZ: ["PSČ ", ["CZ", "SK"]], SK: ["PSČ ", ["SK", "CZ"]], PL: ["kod pocztowy ", ["PL"]], TR: ["posta kodu ", ["TR"]], AU: ["postcode ", ["AU", "NZ", "GB"]], NZ: ["postcode ", ["AU", "NZ", "GB"]], MY: ["poskod ", ["MY"]], ID: ["kode pos ", ["ID"]], TH: ["รหัสไปรษณีย์ ", ["TH"]], SE: ["postnummer ", ["SE", "NO", "DK"]],
}
const wide = (s: string) => s.replace(/[0-9-]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
const split = (key: string, at: number, by: string) => key.slice(0, at) + by + key.slice(at)
const letter = (seed: string, from: string) => from[hash(seed) % from.length]

type Written = { text: string; code: string; hint?: string[]; only?: boolean; marked?: string[] }
/** The ways one code gets written. `marked` lists the countries whose own punctuation this is. */
function writings(country: string, key: string): Written[] {
  const seed = `${country}${key}`
  const two = (n: number) => letter(`${seed}${n}`, "ABDEFGHJLNPQRSTUWXYZ") + letter(`${seed}${n + 1}`, "ABDEFGHJLNPQRSTUWXYZ")
  const digit = (n: number) => String(hash(`${seed}d${n}`) % 10)
  let forms: Written[]
  const plain = (code: string, marked?: string[]): Written => ({ text: code, code, marked })
  if (["GB", "GG", "JE", "IM"].includes(country)) {
    // The end is invented, because the file has outward codes only.
    const full = `${key} ${digit(1)}${two(1)}`
    forms = [plain(key), plain(full), plain(full), plain(full.replace(" ", "")), plain(full.toLowerCase()), plain(full.replace(" ", "").toLowerCase())]
  } else if (country === "CA") {
    const full = `${key} ${digit(1)}${letter(seed, "ABCEGHJKLMNPRSTVWXYZ")}${digit(2)}`
    forms = [plain(key), plain(full), plain(full), plain(full.replace(" ", "")), plain(full.toLowerCase()), plain(full.replace(" ", "-"))]
  } else if (country === "IE") {
    const full = `${key} ${letter(seed, "ACEFHKNPRTVWXY")}${digit(1)}${digit(2)}${digit(3)}`
    forms = [plain(key), plain(full), plain(full.replace(" ", "")), plain(full.toLowerCase())]
  } else if (country === "MT") {
    const full = `${key} ${digit(1)}${digit(2)}${digit(3)}${digit(4)}`
    forms = [plain(full), plain(full.replace(" ", "")), plain(full.toLowerCase())]
  } else if (country === "NL") {
    const full = `${key} ${two(1)}`
    forms = [plain(key), plain(full), plain(full.replace(" ", "")), plain(full.toLowerCase())]
  } else if (country === "US") forms = [plain(key), plain(key), plain(`${key}-${digit(1)}${digit(2)}${digit(3)}${digit(4)}`, ["US"])]
  else if (country === "JP") forms = [plain(split(key, 3, "-"), ["JP"]), plain(key), plain(wide(split(key, 3, "-")), ["JP"])]
  else if (country === "PT") forms = [plain(split(key, 4, "-"), ["PT"]), plain(split(key, 4, " "), ["PT"]), plain(key)]
  else if (country === "BR") forms = [plain(split(key, 5, "-"), ["BR"]), plain(key), plain(`${key.slice(0, 2)}.${key.slice(2, 5)}-${key.slice(5)}`, ["BR"])]
  else if (country === "PL") forms = [plain(split(key, 2, "-"), ["PL"]), plain(key), plain(split(key, 2, " "), ["PL"])]
  else if (["SE", "CZ", "SK"].includes(country)) forms = [plain(split(key, 3, " "), ["SE", "CZ", "SK"]), plain(key)]
  else if (country === "AE") forms = [plain(split(key, 5, " "), ["AE"]), plain(key)]
  else if (country === "IN") forms = [plain(key), plain(split(key, 3, " "), ["IN"])]
  else forms = [plain(key), plain(key)]
  const own = forms[0]
  if (PREFIX[country]) for (const p of PREFIX[country]) forms.push({ ...own, text: `${p}${own.code}`, hint: [country], only: true })
  if (WORD[country]) forms.push({ ...own, text: `${WORD[country][0]}${own.code}`, hint: WORD[country][1] })
  return forms
}
/** The file's key for what someone wrote, if that could be this country's code. */
function keyFor(country: string, code: string): string {
  const s = squeeze(code)
  if (["GB", "GG", "JE", "IM"].includes(country)) return /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(s) ? s.slice(0, -3) : s
  const full: Record<string, [RegExp, number]> = { CA: [/^[A-Z]\d[A-Z]\d[A-Z]\d$/, 3], IE: [/^[A-Z]\d[\dW][A-Z\d]{4}$/, 3], MT: [/^[A-Z]{3}\d{4}$/, 3], NL: [/^\d{4}[A-Z]{2}$/, 4], US: [/^\d{9}$/, 5], PR: [/^\d{9}$/, 5] }
  return full[country]?.[0].test(s) ? s.slice(0, full[country][1]) : s
}
const useOf = (country: string, e: Entry): Use => ({ country, points: e.points.slice(0, 400), names: e.names.slice(0, 60) })
function usesOf(w: Written): Use[] {
  const uses: Use[] = []
  for (const [country, table] of codes) {
    if (w.only && !w.hint!.includes(country)) continue
    const entry = table.get(keyFor(country, w.code))
    if (entry) uses.push(useOf(country, entry))
  }
  const rank = (u: Use) => (w.hint?.includes(u.country) ? 2 : w.marked?.includes(u.country) ? 1 : 0) * 1e12 + (population.get(u.country) ?? 0)
  return uses.sort((a, b) => rank(b) - rank(a))
}
function beside([lat, lng]: Point, seed: string): Point {
  const km = 5 + (hash(`${seed}km`) % 36), turn = ((hash(`${seed}turn`) % 360) * Math.PI) / 180
  return [+(lat + (km * Math.cos(turn)) / 111.2).toFixed(4), +(lng + (km * Math.sin(turn)) / (111.2 * Math.cos((lat * Math.PI) / 180))).toFixed(4)]
}
const pick = (keys: string[], country: string, most: number) => keys.map((key) => [hash(`${country}|${key}`), key] as const).sort((a, b) => a[0] - b[0]).slice(0, most).map(([, key]) => key)

for (const [country, table] of codes) {
  const usual = [...table].filter(([, e]) => !e.cedex).map(([key]) => key)
  for (const key of pick(usual, country, CODES_PER_COUNTRY)) {
    const forms = writings(country, key)
    const w = forms[hash(`${country}|${key}|form`) % forms.length]
    const held = hash(`${country}|${key}|half`) % 2 === 1
    const at = w.text.length - w.code.length
    const span = { core: [at, at + coreOf(country, w.code)], outer: [0, w.text.length] } as Pick<Case, "core" | "outer">
    const entry = table.get(key)!
    const own = useOf(country, entry)
    const uses = usesOf(w)
    add(held, { kind: "bare code, country given", text: w.text, options: { country }, uses: [own], accept: "first", ...span })
    const [lat, lng] = beside(entry.points[hash(`${country}|${key}|row`) % entry.points.length], `${country}${key}`)
    const reach = (u: Use) => Math.min(...u.points.map((p) => distanceKm(lat, lng, ...p)))
    add(held, { kind: "bare code, nearby point given", text: w.text, options: { near: { lat, lng } }, uses: [own, ...uses.filter((u) => u.country !== country && reach(u) <= reach(own))], accept: "any", ...span })
    add(held, { kind: "bare code, nothing given: any real use", text: w.text, uses, accept: "any", ...span })
    if (uses.length > 1) add(held, { kind: "bare code, nothing given: the likeliest country", text: w.text, uses, accept: "first", ...span })
  }
}
for (const country of ["FR", "MQ", "GP", "RE", "GF"]) {
  const table = codes.get(country)!
  for (const key of pick([...table].filter(([, e]) => e.cedex).map(([k]) => k), country, country === "FR" ? 60 : 5)) {
    const text = [`${key} CEDEX`, `${key} Cedex`, key][hash(`${key}cedex`) % 3]
    add(hash(`${country}|${key}|half`) % 2 === 1, { kind: "CEDEX code, country given", text, options: { country }, uses: [useOf(country, table.get(key)!)], accept: "first", core: [0, 5], outer: [0, text.length] })
  }
}

// Part 3, and the hand-written part of 2. `kind | country | text`, and for a real code `| lat,lng | town` with the code in [brackets].
const handMissing: string[] = []
const LUMPED: Record<string, string> = { quantities: "quantities, versions and models", "versions and models": "quantities, versions and models" }
for (const half of ["tuning", "held"] as const)
  for (const line of readFileSync(new URL(`written.${half}.txt`, import.meta.url), "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue
    const [kind, country, marked, point, town] = line.split("|").map((s) => s.trim())
    if (!point) {
      add(half === "held", { kind: `no code: ${LUMPED[kind] ?? kind}`, text: marked, uses: [], accept: "any" })
      if (country) add(half === "held", { kind: "no code: all of the above, country given", text: marked, options: { country }, uses: [], accept: "any" })
      continue
    }
    const start = marked.indexOf("["), code = marked.slice(start + 1, marked.indexOf("]"))
    const use: Use = { country, points: [point.split(",").map(Number) as Point], names: town ? [town] : [] }
    if (!inFile(use, code)) handMissing.push(half === "held" ? country : marked)
    add(half === "held", {
      kind: NAMES[kind], text: marked.replace(/[[\]]/g, ""), uses: [use], accept: "first", inFile: inFile(use, code),
      core: [start, start + coreOf(country, code)], outer: [Math.max(0, start - 6), start + code.length], strict: kind === "beside",
    })
  }

// Codes that look right but aren't in the file, only in countries whose list is close to whole.
const SHAPE: Record<string, (n: string) => string> = {
  DE: (n) => n.slice(0, 5), US: (n) => n.slice(0, 5), IT: (n) => n.slice(0, 5), ES: (n) => n.slice(0, 5), FR: (n) => n.slice(0, 5), AT: (n) => n.slice(0, 4), CH: (n) => n.slice(0, 4), BE: (n) => n.slice(0, 4), DK: (n) => n.slice(0, 4), AU: (n) => n.slice(0, 4), NL: (n) => n.slice(0, 4),
  PL: (n) => split(n.slice(0, 5), 2, "-"), SE: (n) => split(n.slice(0, 5), 3, " "), CZ: (n) => split(n.slice(0, 5), 3, " "),
  GB: (n) => `${letter(n, "ABCDEFGHJKLMNOPRSTUWYZ")}${letter(`${n}b`, "ABCDEFGHJKLMNOPQRSTUVWXY")}${n[0]} ${n[1]}${letter(`${n}c`, "ABDEFGHJLNPQRSTUWXYZ")}${letter(`${n}d`, "ABDEFGHJLNPQRSTUWXYZ")}`,
  CA: (n) => `${letter(n, "ABCDEFGHIJKLMNOPQRSTUVWXYZ")}${n[0]}${letter(`${n}b`, "ABCEGHJKLMNPRSTVWXYZ")} ${n[1]}${letter(`${n}c`, "ABCEGHJKLMNPRSTVWXYZ")}${n[2]}`,
}
for (const [country, shape] of Object.entries(SHAPE))
  for (let i = 0, kept = 0; kept < 8; i++) {
    const text = shape(String(hash(`${country}|none|${i}`)).padStart(10, "0").slice(-7))
    if (codes.get(country)!.has(keyFor(country, text))) continue
    kept++
    add(isHeld(`${country} ${text}`), { kind: "no code: fits the pattern but isn't in the file", text, options: { country }, uses: [], accept: "any" })
  }

mkdirSync(work, { recursive: true })
for (const [half, cases] of Object.entries(halves)) {
  const text = cases.map((c) => JSON.stringify(c)).join("\n") + "\n"
  writeFileSync(`${work}/${half}.jsonl`, text)
  console.log(`${half}: ${cases.length} cases, sha256 ${createHash("sha256").update(text).digest("hex")}`)
}
const kinds = new Set([...halves.tuning, ...halves.held].map((c) => c.kind))
console.table(Object.fromEntries([...kinds].map((k) => [k, { tuning: halves.tuning.filter((c) => c.kind === k).length, held: halves.held.filter((c) => c.kind === k).length }])))
console.log("addresses taken from each file:", JSON.stringify(Object.fromEntries(Object.entries(from).sort((a, b) => b[1] - a[1]).map(([file, n]) => [file.replace(/^france\//, ""), n]))))
const countOf = (list: string[]) => JSON.stringify(Object.fromEntries(Object.entries(Object.groupBy(list, (c) => c)).map(([c, l]) => [c, l!.length]).sort((a: any, b: any) => b[1] - a[1])))
console.log("addresses by country:", countOf(addresses.map((a) => a.country)))
const share = (list: number[], km: number) => `${((100 * list.filter((d) => d <= km).length) / list.length).toFixed(1)}% within ${km} km`
for (const [what, list] of [["lat and lon columns of the regional French files", agreementBeside], ["expected_coordinate", agreement]] as const)
  console.log(`${what}: ${list.length} have a town in cities500, and lie ${[5, 10, 25].map((km) => share(list, km)).join(", ")} of it`)
console.log(`${unplaced} addresses have neither a point nor a town we know`)
const lacking = halves.tuning.filter((c) => c.kind.startsWith("address's code") && c.inFile === false)
console.log(`addresses' codes that the file lacks or puts elsewhere, tuning half: ${lacking.map((c) => `${c.text} ${c.uses[0].names[0]}`).join(" ; ")}`)
console.log(`hand-written codes that the file lacks or puts elsewhere: ${handMissing.join(" ; ") || "none"}`)
console.log("a few tuning cases of each kind")
for (const k of kinds) console.log(`  ${k}: ${halves.tuning.filter((c) => c.kind === k).filter((_, i, l) => i % Math.ceil(l.length / 6) === 0).map((c) => `${c.text}${c.options ? ` ${JSON.stringify(c.options)}` : ""}${c.uses[0] ? ` => ${c.uses[0].names[0]}, ${c.uses[0].country}${c.uses.length > 1 ? ` +${c.uses.length - 1}` : ""}` : ""}`).join(" ; ")}`)
