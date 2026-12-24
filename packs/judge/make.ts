// Turns the sampled addresses into searches, written as people in each country write them. See README.md.
//     cloud/run cpu=2 memory=8 note=judge -- 'node packs/judge/make.ts'
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { distanceKm } from "../../bench/places.ts"

type Address = { country: string; lat: number; lng: number; number: string | null; street: string | null; postcode: string | null; city: string | null; levels: string[] }
/** What a search is made of. `line` is street and number. */
type Parts = { line: string; town: string; region?: string; postcode?: string }
type Format = { parts(a: Address): Parts | null; full(p: Parts): string; short?(p: Parts): string; coded?(p: Parts): string }

const hash = (s: string) => createHash("sha256").update(`judge ${s}`).digest().readUInt32LE() / 2 ** 32
const SMALL = new Set("de del della di do da dos das du des la le les el los las y e i en et a of the van der den und am im".split(" "))
/** Registers often shout. People don't. */
const nice = (s: string) => !/\p{Lu}{2}/u.test(s) || /\p{Ll}/u.test(s.replace(/\b(Road|Street|Drive|Avenue|Lane|Court|Way|Place|Circle|Boulevard)\b/g, "")) ? s
  : s.toLowerCase().replace(/[\p{L}\p{M}']+/gu, (w, at) => at && SMALL.has(w) ? w : w.replace(/^(\p{L}')?\p{L}/u, (x) => x.toUpperCase()))
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim()
const last = (a: Address) => a.levels.filter(Boolean).at(-1) ?? ""
const before = (a: Address) => join(a.number, nice(a.street ?? ""))
const after = (a: Address) => join(nice(a.street ?? ""), a.number)

const CO: Record<string, string> = Object.fromEntries("AMA=Amazonas ANT=Antioquia ARA=Arauca ATL=Atlántico BOL=Bolívar BOY=Boyacá CAL=Caldas CAQ=Caquetá CAS=Casanare CAU=Cauca CES=Cesar CHO=Chocó COR=Córdoba CUN=Cundinamarca DC=D.C. GUV=Guaviare HUI=Huila LAG=La_Guajira MAG=Magdalena MET=Meta NAR=Nariño NSA=Norte_de_Santander PUT=Putumayo QUI=Quindío RIS=Risaralda SAN=Santander SUC=Sucre TOL=Tolima VAC=Valle_del_Cauca VID=Vichada".split(" ").map((p) => p.replaceAll("_", " ").split("=")))
const DE: Record<string, string> = { BW: "Baden-Württemberg", BY: "Bayern", BE: "Berlin", BB: "Brandenburg", HB: "Bremen", HH: "Hamburg", HE: "Hessen", MV: "Mecklenburg-Vorpommern", NI: "Niedersachsen", NW: "Nordrhein-Westfalen", RP: "Rheinland-Pfalz", SL: "Saarland", SN: "Sachsen", ST: "Sachsen-Anhalt", SH: "Schleswig-Holstein", TH: "Thüringen" }

/** Street, postcode and town, as in most of Europe. */
const european = (line: (a: Address) => string, town: (a: Address) => string = last, code = (c: string) => c): Format => ({
  parts: (a) => ({ line: line(a), town: nice(town(a)), postcode: a.postcode ? code(a.postcode) : undefined }),
  full: (p) => [p.line, join(p.postcode, p.town)].filter(Boolean).join(", "),
  coded: (p) => join(p.postcode, p.town),
})
const spaced = (c: string) => c.replace(/^(\d{3})(\d{2})$/, "$1 $2")
/** Number, street, town, region and postcode, as in most English-speaking countries. */
const english = (town: (a: Address) => string, comma: string, code = (c: string) => c): Format => ({
  parts: (a) => ({ line: before(a), town: nice(town(a)), region: a.levels[0], postcode: a.postcode ? code(a.postcode) : undefined }),
  full: (p) => `${p.line}, ${p.town}${comma} ${join(p.region, p.postcode)}`,
  short: (p) => `${p.town}${comma} ${p.region}`,
  coded: (p) => join(p.town, p.postcode),
})
/** Street, town and region, where the register has no postcodes. */
const regional = (parts: Format["parts"], short = (p: Parts) => `${p.town}, ${p.region}`): Format => ({ parts, full: (p) => `${p.line}, ${p.region ? short(p) : p.town}`, short: (p) => (p.region ? short(p) : p.town) })
const chain = (number: (n: string) => string): Format => ({
  parts: (a) => ({ line: `${a.street ?? ""}${number(a.number ?? "")}`.normalize("NFKC"), region: a.levels[0], town: a.levels[1] ?? "" }),
  full: (p) => `${p.region}${p.town}${p.line}`, short: (p) => `${p.region}${p.town}`,
})

const FORMATS: Record<string, Format> = {
  US: english((a) => (a.city ?? (/county$/i.test(last(a)) || a.levels.length < 2 ? "" : last(a))).replace(/^(village|city|town|borough|township) of /i, ""), ","),
  CA: english(last, ",", (c) => c.replace(/^(\w{3})(\w{3})$/, "$1 $2")),
  AU: english(last, ""),
  NZ: regional((a) => ({ line: before(a), town: a.levels[1] ?? "", region: a.levels[0] === a.levels[1] ? undefined : a.levels[0] })),
  BR: {
    parts: (a) => ({ line: [nice(a.street ?? ""), a.number].filter(Boolean).join(", "), town: last(a), region: a.levels[0], postcode: a.postcode ?? undefined }),
    full: (p) => [p.line, join(p.town, "-", p.region), p.postcode].filter(Boolean).join(", "), short: (p) => `${p.town} - ${p.region}`, coded: (p) => join(p.postcode, p.town),
  },
  MX: {
    parts: (a) => ({ line: after(a), town: last(a), region: a.levels[0], postcode: a.postcode ?? undefined }),
    full: (p) => `${p.line}, ${join(p.postcode, p.town)}, ${p.region}`, short: (p) => `${p.town}, ${p.region}`, coded: (p) => join(p.postcode, p.town),
  },
  CO: regional((a) => ({ line: join(nice(a.street ?? "").replace(/^Kr\b/i, "Carrera").replace(/^Cl\b/i, "Calle"), a.number && `# ${a.number.replace(/ (?=\S+$)/, "-")}`), town: last(a), region: CO[a.levels[0]] ?? "" })),
  CL: regional((a) => ({ line: after(a), town: nice(last(a)), region: /METROPOLITANA/.test(a.levels[0]) ? "Santiago" : nice(a.levels[0]).replace(/^(Del|De la|De los|De) /i, "") })),
  UY: regional((a) => ({ line: after(a), town: nice(last(a)).replace(/ Rural$/, ""), region: a.levels[0] === a.levels[1] ? undefined : nice(a.levels[0]) })),
  IT: regional((a) => ({ line: after(a), town: last(a), region: a.levels[1] }), (p) => `${p.town} (${p.region})`),
  DE: regional((a) => ({ line: after(a), town: last(a).split(",")[0], region: DE[a.levels[0]] })),
  EE: regional((a) => ({ line: after(a), town: (/linnaosa$/.test(last(a)) ? a.levels[1] ?? "" : last(a)).replace(/ (linn|alevik|alev|küla)$/, ""), region: a.levels[0] })),
  RS: regional((a) => ({ line: after(a), town: nice(last(a)) })),
  JP: chain((n) => n),
  TW: chain((n) => n),
  HK: regional((a) => ({ line: before(a), town: nice(last(a).replace(/ DISTRICT$/, "")), region: "Hong Kong" })),
  SG: { parts: (a) => ({ line: before(a), town: "Singapore", postcode: a.postcode ?? undefined }), full: (p) => `${p.line}, ${join(p.town, p.postcode)}`, coded: (p) => join(p.town, p.postcode) },
  FR: european(before), LU: european(before), PF: european(before),
  ES: european(after), NL: european(after, last, (c) => c.replace(/^(\d{4})(\w{2})$/, "$1 $2")), BE: european(after), AT: european(after), CH: european(after), LI: european(after),
  DK: european(after), FI: european(after), IS: european(after), FO: european(after), NO: european(after, (a) => a.city ?? last(a)), HR: european(after),
  PL: european((a) => (a.street ? `ul. ${after(a)}` : join(last(a), a.number))), CZ: european((a) => (a.street ? after(a) : join(last(a), a.number)), last, spaced), SK: european((a) => (a.street ? after(a) : join(last(a), a.number)), last, spaced),
  SI: european((a) => after(a), (a) => a.city ?? last(a)), PT: european(after, (a) => last(a).replace(/ [A-Z]{3}$/, "")), GL: european(after, (a) => a.levels[0]),
}

const [TUNING, SEALED] = [[300, 200], [1000, 500]]  // searches a country: drawn by address, and one a town
const by = new Map<string, Address[]>()
for (const line of readFileSync("data/addresses/sample.jsonl", "utf8").trimEnd().split("\n")) { const a = JSON.parse(line); (by.get(a.country) ?? by.set(a.country, []).get(a.country)!).push(a) }
const out: Record<string, object[]> = { tuning: [], sealed: [] }
for (const [country, addresses] of by) {
  const format = FORMATS[country]
  if (!format) { console.log(country, "left out: its register doesn't write towns the way people do"); continue }
  const usable = addresses.map((a) => ({ a, p: format.parts(a) })).filter((x): x is { a: Address; p: Parts } => !!x.p?.town && !!x.p.line)
  // A town that the register has twice, far apart under one region, can't be told from its name.
  const spots = new Map<string, Address>(), twice = new Set<string>(), name = (p: Parts) => `${p.region ?? ""}|${p.town.toLowerCase()}`
  for (const { a, p } of usable) { const first = spots.get(name(p)); if (!first) spots.set(name(p), a); else if (distanceKm(first.lat, first.lng, a.lat, a.lng) > 50) twice.add(name(p)) }
  const taken = { tuning: [0, 0], sealed: [0, 0] }, towns = new Set<string>(), queries = new Set<string>()
  let dropped = 0
  for (const [turn, list] of [usable, usable].entries()) for (const { a, p } of list) {
    const half = hash(`${country} ${p.town.toLowerCase()}`) < 1 / 3 ? "tuning" : "sealed", limit = (half === "tuning" ? TUNING : SEALED)[turn]
    if (taken[half][turn] >= limit || (turn === 1 && towns.has(name(p)))) continue
    const pick = hash(`${a.lat},${a.lng},${a.street},${a.number}`), vague = twice.has(name(p)) || (!p.region && !p.postcode && twice.has(name(p)))
    let kind = "full address", query = format.full(p)
    if (pick < 0.15 && p.postcode && format.coded) [kind, query] = ["town and postcode", format.coded(p)]
    else if (pick < 0.3 && format.short && !vague) [kind, query] = ["town and region", format.short(p)]
    else if (pick < 0.45 && p.postcode && p.region && !vague) [kind, query] = ["address without its postcode", format.full({ ...p, postcode: undefined }).replace(/, *$/, "")]
    else if (pick < 0.6) [kind, query] = ["address typed in a hurry", format.full(p).toLowerCase().replace(/[,()#]+/g, " ").replace(/ - /g, " ").replace(/\s+/g, " ").trim()]
    if (vague && !p.postcode) { dropped++; continue }
    if (queries.has(query)) continue
    queries.add(query); towns.add(name(p)); taken[half][turn]++
    out[half].push({ group: country, country, kind, query, lat: a.lat, lng: a.lng, km: 25, sample: turn ? "town" : "address", source: "Overture addresses" })
  }
  console.log(country, "tuning", taken.tuning.join("+"), "sealed", taken.sealed.join("+"), `dropped as ambiguous ${dropped}`)
}
for (const [half, rows] of Object.entries(out)) writeFileSync(`data/addresses/${half}.jsonl`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
console.log(out.tuning.length, "tuning,", out.sealed.length, "sealed,", createHash("sha256").update(readFileSync("data/addresses/sealed.jsonl")).digest("hex").slice(0, 16))
for (const country of by.keys()) for (const r of (out.tuning as any[]).filter((r) => r.country === country).slice(0, 3)) console.log(`   ${country} ${r.kind}: ${r.query}`)
