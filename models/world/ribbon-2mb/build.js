import { assemble } from "./assemble.js"
import { engine, unpack } from "./runtime.js"
import { quantize } from "./quantize.js"
import { cross } from "./cross.js"
import fs from "node:fs"

import { fold, hash, needsAliasCheck, contexts } from "./common.js"
import { encodeAliases } from "./alias-pack.js"
import { pack } from "./pack.js"
const root = "../../../../datasets/"
const read = (file) =>
  fs
    .readFileSync(root + file, "utf8")
    .trimEnd()
    .split("\n")
const P = read("train/places.jsonl").map((x) => JSON.parse(x))
// Population order chooses the representative for each 21 km cluster.
const { radius, preserve, canonicalBits, aliasBits, aliases: budget, homonyms, display } = JSON.parse(
  fs.readFileSync("config.json"),
)
const countryNames = {}, countries = {},
  regions = new Map(),
  groups = [],
  grid = new Map(),
  names = new Map()
for (const line of read("geonames/countryInfo.txt")) {
  if (line.startsWith("#")) continue
  const [cc, iso, , , name, capital] = line.split("\t")
  countryNames[cc] = name
  countries[cc] = [fold(name), fold(iso), fold(capital)]
}
const short = {
  US: "unitedstatesofamerica america",
  CN: "prc",
  DE: "ger deutschland",
  GB: "uk britain greatbritain england",
  TR: "turkey turkiye",
  NL: "holland",
  FR: "france",
  KR: "korea southkorea",
  ZA: "rsa",
  IT: "italia",
  RU: "russianfederation",
  MX: "mexico",
  CZ: "czechrepublic czechia",
  BR: "brasil",
  ES: "espana",
  JP: "nippon",
  IN: "bharat",
  VN: "vietnam",
  AE: "uae",
  CH: "schweiz suisse",
  AR: "argentina",
  TW: "taiwan",
  TH: "thailand",
}
for (const cc in short) countries[cc].push(...short[cc].split(" "))
const R = (6371 * Math.PI) / 180

for (const [i, p] of P.entries()) {
  const key = fold(p.name),
    rid = p.country + "." + p.region
  let g = regions.get(rid)
  if (!g) {
    g = {
      id: groups.length,
      cc: p.country,
      name: fold(p.regionName || ""),
      code: /^[A-Z]{2,3}$/.test(p.region) ? fold(p.region) : "",
      pts: [],
    }
    groups.push(g)
    regions.set(rid, g)
  }
  let a = names.get(key)
  if (!a) names.set(key, a = [])
  let repeat = a.find((o) => o.g === g)
  if (repeat) {
    p.point = repeat
    continue
  }
  const x = (p.lat * R) / radius,
    y = (p.lng * R) / radius,
    c = Math.cos((p.lat * Math.PI) / 180)
  let best = 1,
    point
  for (let j = Math.floor(x) - 1; j <= Math.floor(x) + 1; j++) {
    const col = Math.floor(y * Math.cos(((j + 0.5) * radius) / 6371))
    for (let l = col - 2; l <= col + 2; l++) {
      const b = grid.get(g.id + ":" + j + ":" + l)
      if (b) {
        for (const t of b) {
          let d = (t.x - x) ** 2 + ((t.y - y) * c) ** 2
          if (d < best && i >= preserve) {
            best = d
            point = t
          }
        }
      }
    }
  }
  if (!point) {
    const h = g.id + ":" + Math.floor(x) + ":" + Math.floor(y * Math.cos(((Math.floor(x) + 0.5) * radius) / 6371))
    let b = grid.get(h)
    if (!b) grid.set(h, b = [])
    point = { x, y, g, i, lat: Math.round(p.lat * 24), lng: Math.round(p.lng * 24) }
    b.push(point)
    g.pts.push(point)
  }
  p.point = point
  a.push(point)
}
const ranks = [], coords = [], dict = []
function put(v) {
  v = v < 0 ? -2 * v - 1 : 2 * v
  while (v >= 128) {
    coords.push((v & 127) | 128)
    v >>>= 7
  }
  coords.push(v)
}
function morton(v) {
  v = (v | (v << 8)) & 0x00ff00ff
  v = (v | (v << 4)) & 0x0f0f0f0f
  v = (v | (v << 2)) & 0x33333333
  return (v | (v << 1)) & 0x55555555
}
let N = 0
for (const g of groups) {
  dict.push([g.cc, g.name, g.code, g.pts.length, P[g.pts[0].i].regionName || null])
  let x = 0,
    y = 0
  for (const t of g.pts) t.z = morton(t.lat + 3000) * 2 + morton(t.lng + 6000)
  for (const t of g.pts.sort((a, b) => a.z - b.z)) {
    t.id = N++
    ranks.push(t.i < 500 ? 3 : t.i < 4000 ? 2 : t.i < 12000 ? 1 : 0)
    put(t.lat - x)
    put(t.lng - y)
    x = t.lat
    y = t.lng
  }
}
const ids = new Map(P.map((p) => [p.id, p]))
const multiplicity = new Map()
const heads = {}, airports = Buffer.alloc(26 ** 3 * 2)
for (const p of P) {
  if (heads[p.country] === undefined || fold(p.name) === countries[p.country]?.[2]) heads[p.country] = p.point.id
}
for (const line of read("geonames/cities500.txt")) {
  const [id, , , aliases, , , , type] = line.split("\t"), p = ids.get(+id)
  if (!p) continue
  if (type === "PPLC") heads[p.country] = p.point.id
  for (const name of aliases.split(",")) {
    const k = fold(name)
    if (k) multiplicity.set(k, 1 + (multiplicity.get(k) || 0))
    if (!/^[A-Z]{3}$/.test(name)) continue
    const pos = 2 * ((name.charCodeAt(0) - 65) * 676 + (name.charCodeAt(1) - 65) * 26 + name.charCodeAt(2) - 65)
    const old = airports.readUInt16LE(pos)
    if (!old || ranks[old - 1] < ranks[p.point.id]) airports.writeUInt16LE(p.point.id + 1, pos)
  }
}
const extra = [], counts = [], groupsBySize = Array.from({ length: 6 }, () => [])
const canonical = new Map(), aliases = new Map()
let amb = 0
for (const [key, all] of names) {
  if (!key) continue
  if (all.length > 1 && N + amb < 65536 && amb < homonyms) {
    groupsBySize[Math.min(5, all.length)].push([key, all])
    amb++
  } else canonical.set(key, all[0].id)
}
let ix = N
for (const [length, list] of groupsBySize.entries()) {
  counts.push(list.length)
  for (const [k, all] of list) {
    canonical.set(k, ix++)
    for (const t of all.slice(0, length)) extra.push(t.id & 255, t.id >> 8)
  }
}
// Prefer keys that cover independent spellings in several scripts.
const candidates = new Map()

const residual = JSON.parse(fs.readFileSync("residual.json"))
for (const [k, i] of residual) {

  const key = cross(k)
  if (!key || key === fold(P[i].name)) continue
  const entry = candidates.get(key)
  const weight = Math.min(4, multiplicity.get(k) || 1)
  if (!entry) candidates.set(key, { i, mass: weight })
  else if (entry.i === i) entry.mass += weight
}
for (const entry of candidates.values()) {
  const { i, mass } = entry
  entry.priority = (i + 5000) / mass ** 3
}
const ordered = [...candidates].sort(([, a], [, b]) => a.priority - b.priority)
for (const [k, { i }] of ordered.slice(0, budget)) aliases.set(k, P[i].point.id)
const labels = {}
for (const p of P.slice(0, display)) labels[p.point.id] ??= p.name
console.log({ N, amb, canonical: canonical.size, aliases: aliases.size, extra: extra.length })
const encoded = encodeAliases(aliases, N, aliasBits)
const aliasChecks = new Map()
for (const [key, id] of aliases) {
  if (needsAliasCheck(key)) aliasChecks.set(key + ":" + id, 0)
}
const tables = [pack(canonical, canonicalBits, 16), ...encoded.parts, pack(aliasChecks, 4, 0)]
const regionCodes = {
  canada: "",
  alberta: "ab",
  britishcolumbia: "bc",
  manitoba: "mb",
  newbrunswick: "nb",
  newfoundlandandlabrador: "nl",
  novascotia: "ns",
  ontario: "on",
  quebec: "qc",
  saskatchewan: "sk",
  princeedwardisland: "pe",
  newsouthwales: "nsw",
  victoria: "vic",
  queensland: "qld",
  westernaustralia: "wa",
  southaustralia: "sa",
  tasmania: "tas",
  australiancapitalterritory: "act",
  northernterritory: "nt",
}
const hints = {}
function hint(k, c) {
  if (!k) return
  const a = hints["." + k] ??= []
  if (!a.includes(c)) a.push(c)
}
for (const [cc, v] of Object.entries(countries)) {
  hint(cc.toLowerCase(), cc)
  v.forEach((s, i) => {
    if (i !== 2) hint(s, cc)
  })
}
dict.forEach(([cc, name, code], i) => {
  hint(name, i)
  hint(code, i)
  if (cc === "CA" || cc === "AU") hint(regionCodes[name], i)
  const simple = name.replace(
    /(region|province|oblast|district|governorate|county|prefecture|state|department)$/,
    "",
  )
  if (simple !== name && simple.length >= 4) hint(simple, i)
})
// Sparse administrative vocabulary. One hash can refer to several
// countries and provinces, so keep a sorted list of (hash, target) pairs.
const cc = Object.keys(countries)
const vocab = Object.entries(hints).flatMap(([key, list]) =>
  list.map((value) => [hash(key.slice(1)), typeof value === "string" ? dict.length + cc.indexOf(value) : value])
)
vocab.sort((a, b) => a[0] - b[0])
if (new Set(vocab.map((x) => x[0])).size !== Object.keys(hints).length) throw Error("hint collision")
const strings = Buffer.from([...dict.map((d) => d[4] || ""), ...Object.values(labels)].join("\0") + "\0")
const header = {
  counts,
  heads,
  cc,
  countryNames,
  capitals: Object.fromEntries(cc.map((k) => [k, countries[k][2]])),
  vocab: vocab.length,
  regions: dict.length,
  labels: Object.keys(labels).length,
  strings: strings.length,
  N,
  amb,
  widths: encoded.widths,
}
const words = (a) => Buffer.from(Uint16Array.from(a).buffer)
const spell = Buffer.alloc(contexts * 4)
for (const key of canonical.keys()) {
  if (!/^[a-z]+$/.test(key)) continue
  let prefix = 0
  for (const c of key + "`") {
    const next = c.charCodeAt(0) - 96
    spell.writeUInt32LE(spell.readUInt32LE(prefix * 4) | (1 << next), prefix * 4)
    prefix = (prefix * 27 + next) % contexts
  }
}
const parts = [
  Buffer.from(Uint32Array.from(vocab, (x) => x[0]).buffer),
  words(vocab.map((x) => x[1])),
  words(dict.map((d) => d[3])),
  Buffer.from(dict.map((d) => cc.indexOf(d[0]))),
  words(Object.keys(labels)),
  strings,
  airports,
  Buffer.from(coords),
  Buffer.from(ranks),
  Buffer.from(extra),
  encoded.classes,
  spell,
]
for (const d of dict) if (!cc.includes(d[0])) throw Error("missing country " + d[0])
const sights = fs.readFileSync("sights.bin")
const postal = fs.readFileSync("postal.bin")
// Replay only rule-derived GeoNames aliases. For those the ranker misses,
// a membership check on (query, proposed point) replaces a second location ID.
const reference = engine(
  unpack(assemble(header, parts, tables, sights, postal)),
  JSON.parse(quantize("net.json")),
  null,
  JSON.parse(quantize("pair.json")),
)
const corrections = new Map()
for (const [key, i] of JSON.parse(fs.readFileSync("inferred.json"))) {
  if (i >= 105000) continue
  const place = P[i], guess = reference.forward(key)
  const scale = Math.cos(place.lat * Math.PI / 180)
  if (guess && Math.hypot(place.lat - guess.lat, (place.lng - guess.lng) * scale) < .225) continue
  corrections.set(key + ":" + place.point.id, 0)
}
console.log({ corrections: corrections.size })
tables.push(pack(corrections, 10, 0))
fs.writeFileSync("dist/model.bin", assemble(header, parts, tables, sights, postal))
