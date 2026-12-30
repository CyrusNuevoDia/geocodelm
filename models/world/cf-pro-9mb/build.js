import { profiles } from "./language-build.js"
import fs from "node:fs"

import { fold, hash, contexts } from "./common.js"
import { pack } from "./pack.js"
const root = "../../../../datasets/"
const read = (file) =>
  fs
    .readFileSync(root + file, "utf8")
    .trimEnd()
    .split("\n")
const P = read("train/places.jsonl").map((x) => JSON.parse(x))
// Keep the largest 12,000 places separate. Other names can share a nearby point within their own region.
const radius = 6
const countries = {},
  regions = new Map(),
  groups = [],
  grid = new Map(),
  names = new Map()
for (const line of read("geonames/countryInfo.txt")) {
  if (line.startsWith("#")) continue
  const [cc, iso, , , name, capital] = line.split("\t")
  countries[cc] = [fold(name), fold(iso), fold(capital)]
}
const short = {
  US: "unitedstatesofamerica america",
  CN: "prc",
  DE: "ger deutschland",
  GB: "uk britain greatbritain england",
  TR: "turkey turkiye",
  NL: "netherlands holland",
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
  if (!a) names.set(key, (a = []))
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
      if (b)
        for (const t of b) {
          let d = (t.x - x) ** 2 + ((t.y - y) * c) ** 2
          if (d < best && i >= 12000 && t.i >= 12000) {
            best = d
            point = t
          }
        }
    }
  }
  if (!point) {
    const h =
      g.id + ":" + Math.floor(x) + ":" + Math.floor(y * Math.cos(((Math.floor(x) + 0.5) * radius) / 6371))
    let b = grid.get(h)
    if (!b) grid.set(h, (b = []))
    point = { x, y, g, i, lat: Math.round(p.lat * 32), lng: Math.round(p.lng * 32) }
    b.push(point)
    g.pts.push(point)
  }
  p.point = point
  a.push(point)
}
const ranks = [],
  coords = [],
  dict = []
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
  dict.push([g.cc, g.name, g.code, g.pts.length])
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
const heads = {},
  airports = Buffer.alloc(26 ** 3 * 4)
for (const p of P) {
  if (heads[p.country] === undefined) heads[p.country] = p.point.id
  p.aliases = new Set()
}
for (const line of read("train/aliases.jsonl")) {
  const { id, text } = JSON.parse(line)
  ids.get(id).aliases.add(fold(text))
}
const capitals = new Set()
for (const line of read("geonames/cities500.txt")) {
  const [id, , , aliases, , , , type] = line.split("\t"),
    p = ids.get(+id)
  if (!p) continue
  if (type === "PPLC" && (!capitals.has(p.country) || fold(p.name) === countries[p.country]?.[2])) {
    heads[p.country] = p.point.id
    capitals.add(p.country)
  }
  for (const name of aliases.split(",")) {
    if (/^[A-Z]{3}$/.test(name)) {
      const pos =
        4 * ((name.charCodeAt(0) - 65) * 676 + (name.charCodeAt(1) - 65) * 26 + name.charCodeAt(2) - 65)
      const old = airports.readUInt32LE(pos)
      if (!old || ranks[old - 1] < ranks[p.point.id]) airports.writeUInt32LE(p.point.id + 1, pos)
    }
    p.aliases.add(fold(name))
  }
}
const other = new Map()
for (const p of P) {
  for (const k of p.aliases) {
    if (!k) continue
    let a = names.get(k) ?? other.get(k)
    if (!a) other.set(k, [p.point])
    else if (a.length < 12 && !a.some((t) => t.g === p.point.g)) a.push(p.point)
  }
  delete p.aliases
}
const extra = [],
  upper = [],
  counts = [],
  groupsBySize = Array.from({ length: 13 }, () => [])
const canonical = new Map(),
  aliases = new Map()
let amb = 0
for (const [source, out] of [
  [names, canonical],
  [other, aliases],
]) {
  for (const [key, all] of source) {
    if (!key) continue
    if (all.length > 1 && N + amb < 262144) {
      groupsBySize[Math.min(12, all.length)].push([out, key, all])
      amb++
    } else out.set(key, all[0].id)
  }
}
let ix = N
for (const [length, list] of groupsBySize.entries()) {
  counts.push(list.length)
  for (const [out, k, all] of list) {
    out.set(k, ix++)
    for (const t of all.slice(0, length)) {
      const i = extra.length >> 1
      upper[i >> 2] |= (t.id >> 16) << (2 * (i & 3))
      extra.push(t.id & 255, (t.id >> 8) & 255)
    }
  }
}
console.log({ N, amb, canonical: canonical.size, aliases: aliases.size, extra: extra.length })
const tables = [
  pack(canonical, 14, 18),
  pack(aliases, 10, 18),
  pack(new Map(Array.from(canonical.keys(), (k) => [k, hash(k, 7491) & 511])), 0, 9),
]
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
const header = {
  profiles: profiles(P),
  counts,
  heads,
  countries,
  dict,
  N,
  amb,
  tables: tables.map((t) => t[0]),
}
fs.writeFileSync(
  "core.bin",
  Buffer.concat([
    Buffer.from(JSON.stringify(header) + "\n"),
    airports,
    Buffer.from(coords),
    Buffer.from(ranks),
    Buffer.from(extra),
    Buffer.from(upper),
    ...tables.map((t) => t[1]),
    spell,
  ]),
)
