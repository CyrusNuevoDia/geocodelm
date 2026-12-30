// node packages/core/build/timezones.ts [out=packages/core/src/timezone.ts]
// node packages/core/build/timezones.ts --coasts
// Compiles GeoNames cities500.txt + admin1CodesASCII.txt into a
// zero-dependency, synchronous offline IANA timezone resolver (packages/core/src/timezone.ts)
// that stays under 15 KB brotli.
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"

const outPath = resolve(
  process.argv.find((a) => a.startsWith("out="))?.slice(4) ?? "packages/core/src/timezone.ts",
)
const RAD = Math.PI / 180
const COORD_SCALE = 100 // 0.01 deg (~1.1 km) coordinate quantization

type City = {
  lat: number
  lng: number
  x: number
  y: number
  z: number
  pop: number
  tz: string
  region: string | null
  name: string
}

type Anchor = {
  qlat: number
  qlng: number
  x: number
  y: number
  z: number
  tz: string
  pinned?: boolean
}

type CountryState = {
  list: City[]
  anchors: Anchor[]
}

// Genuinely multi-timezone countries in cities500.txt.
// Countries with 1-2 GeoNames border-bleed entries (e.g. IN/Asia/Karachi, TR/Asia/Baghdad,
// SK/Europe/Prague, BN/Asia/Pontianak) resolve cleanly as single-timezone countries.
const MULTI_COUNTRIES = new Set([
  "AR", "AU", "BR", "CA", "CD", "CL", "CN", "CY", "EC", "ES",
  "FM", "GL", "ID", "KI", "KZ", "MH", "MN", "MX", "MY", "NZ",
  "PF", "PG", "PS", "PT", "RU", "UA", "US", "UZ", "VN",
])

// Known GeoNames border/tagging typos inside multi-timezone countries.
const FOREIGN_TYPOS = new Set([
  "CA|America/Detroit",
  "CN|Asia/Macau",
  "CN|Asia/Yakutsk",
  "CY|Europe/Athens",
  "ID|Asia/Ho_Chi_Minh",
  "UZ|Asia/Bishkek",
  "VN|Asia/Shanghai",
  "VN|Asia/Vientiane",
])

// Countries where Layer 1 (country, region) single-zone overrides add real speed & border accuracy.
const REGION_COUNTRIES = new Set([
  "AR", "AU", "BR", "CA", "CD", "CL", "CN", "EC", "ES", "ID",
  "KZ", "MN", "MX", "MY", "PG", "PT", "RU", "UA", "US", "UZ", "VN",
])

// Standard postal abbreviations for single-zone states/provinces (CRM / ETL enrichment).
// Only included when the region itself is verified single-zone in cities500.txt.
const REGION_ALIASES: Record<string, Record<string, string[]>> = {
  US: {
    arkansas: ["ar"], california: ["ca"], colorado: ["co"], connecticut: ["ct"],
    delaware: ["de"], "district of columbia": ["dc"], georgia: ["ga"], hawaii: ["hi"],
    illinois: ["il"], iowa: ["ia"], louisiana: ["la"], maine: ["me"],
    maryland: ["md"], massachusetts: ["ma"], minnesota: ["mn"], mississippi: ["ms"],
    missouri: ["mo"], montana: ["mt"], nevada: ["nv"], "new hampshire": ["nh"],
    "new jersey": ["nj"], "new mexico": ["nm"], "new york": ["ny"],
    "north carolina": ["nc"], ohio: ["oh"], oklahoma: ["ok"], pennsylvania: ["pa"],
    "rhode island": ["ri"], "south carolina": ["sc"], utah: ["ut"], vermont: ["vt"],
    virginia: ["va"], washington: ["wa"], "west virginia": ["wv"],
    wisconsin: ["wi"], wyoming: ["wy"],
  },
  CA: {
    alberta: ["ab"], manitoba: ["mb"], "new brunswick": ["nb"],
    "prince edward island": ["pe", "pei"],
  },
  AU: {
    "australian capital territory": ["act"], "northern territory": ["nt"],
    queensland: ["qld"], "south australia": ["sa"], tasmania: ["tas"],
    "western australia": ["wa"],
  },
  BR: {
    acre: ["ac"], alagoas: ["al"], amapa: ["ap"], bahia: ["ba"], ceara: ["ce"],
    "federal district": ["df", "distrito federal"], maranhao: ["ma"],
    "mato grosso do sul": ["ms"], paraiba: ["pb"], parana: ["pr"],
    "rio de janeiro": ["rj"], "rio grande do norte": ["rn"],
    "rio grande do sul": ["rs"], rondonia: ["ro"], roraima: ["rr"],
    "santa catarina": ["sc"], "sao paulo": ["sp"], tocantins: ["to"],
  },
}

// Sparse real-world IANA zones missing from cities500.txt (population < 500 or polar).
const SPARSE_ANCHORS: Record<string, Array<{ lat: number; lng: number; tz: string }>> = {
  US: [
    { lat: 51.88, lng: -176.66, tz: "America/Adak" },
  ],
  AU: [
    { lat: -31.68, lng: 128.88, tz: "Australia/Eucla" },
    { lat: -31.56, lng: 159.08, tz: "Australia/Lord_Howe" },
  ],
  NZ: [
    // Two Auckland suburbs in cities500.txt are mistagged Pacific/Chatham; pin real Chatham Islands (Waitangi).
    { lat: -43.95, lng: -176.56, tz: "Pacific/Chatham" },
  ],
  GL: [
    { lat: 70.49, lng: -21.96, tz: "America/Scoresbysund" },
    { lat: 76.77, lng: -18.67, tz: "America/Danmarkshavn" },
  ],
  AQ: [
    { lat: -77.85, lng: 166.67, tz: "Antarctica/McMurdo" },
    { lat: -64.77, lng: -64.05, tz: "Antarctica/Palmer" },
    { lat: -67.57, lng: -68.13, tz: "Antarctica/Rothera" },
    { lat: -72.01, lng: 2.53, tz: "Antarctica/Troll" },
    { lat: -69.0, lng: 39.58, tz: "Antarctica/Syowa" },
    { lat: -67.6, lng: 62.87, tz: "Antarctica/Mawson" },
    { lat: -68.58, lng: 77.97, tz: "Antarctica/Davis" },
    { lat: -78.46, lng: 106.84, tz: "Antarctica/Vostok" },
    { lat: -66.28, lng: 110.53, tz: "Antarctica/Casey" },
    { lat: -66.66, lng: 140.0, tz: "Antarctica/DumontDUrville" },
  ],
  UM: [
    { lat: 28.21, lng: -177.38, tz: "Pacific/Midway" },
    { lat: 19.28, lng: 166.65, tz: "Pacific/Wake" },
    { lat: 5.88, lng: -162.08, tz: "Pacific/Honolulu" },
  ],
}

// Uninhabited territories present in countryInfo.txt but absent from cities500.txt.
const EXTRA_SINGLE: Record<string, string> = {
  BV: "Etc/UTC",
  HM: "Indian/Kerguelen",
}

function normRegion(raw: string): string {
  let s = raw.trim().toLowerCase()
  if (/[^\x00-\x7f]/.test(s)) {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  }
  return s
}

function toVec(lat: number, lng: number) {
  const rlat = lat * RAD
  const rlng = lng * RAD
  const clat = Math.cos(rlat)
  return { x: clat * Math.cos(rlng), y: clat * Math.sin(rlng), z: Math.sin(rlat) }
}

function makeAnchor(lat: number, lng: number, tz: string, pinned = false): Anchor {
  const qlat = Math.round(lat * COORD_SCALE)
  const qlng = Math.round(lng * COORD_SCALE)
  const rlat = qlat / COORD_SCALE
  const rlng = qlng / COORD_SCALE
  return { qlat, qlng, ...toVec(rlat, rlng), tz, pinned }
}

function loadData() {
  const admin1 = new Map<string, string>()
  for (const line of readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n")) {
    const cols = line.split("\t")
    if (cols[0] && cols[1]) admin1.set(cols[0], cols[1])
  }

  const citiesByCC = new Map<string, City[]>()
  for (const line of readFileSync("datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
    if (!line) continue
    const c = line.split("\t")
    const cc = c[8]
    const tz = c[17]
    if (!cc || !tz) continue
    const lat = Number(c[4])
    const lng = Number(c[5])
    const pop = Number(c[14]) || 0
    const region = admin1.get(`${cc}.${c[10]}`) ?? null
    const city: City = { lat, lng, ...toVec(lat, lng), pop, tz, region, name: c[1] }
    const list = citiesByCC.get(cc)
    if (list) list.push(city)
    else citiesByCC.set(cc, [city])
  }
  return citiesByCC
}

// Split the largest remaining gap first, even if the towns there are small.
// Reconsider both sides after each split, since a new site moves the border.
function refine(cc: string, list: City[], anchors: Anchor[]) {
  const cities = list.filter(p => !FOREIGN_TYPOS.has(`${cc}|${p.tz}`) &&
    !SPARSE_ANCHORS[cc]?.some(a => a.tz === p.tz))
  const best = new Float64Array(cities.length).fill(-2)
  const owner = new Array<Anchor>(cities.length)
  function add(a: Anchor) {
    for (let i = 0; i < cities.length; i++) {
      const p = cities[i]
      const dot = p.x * a.x + p.y * a.y + p.z * a.z
      if (dot > best[i]) {
        best[i] = dot
        owner[i] = a
      }
    }
  }
  for (const a of anchors) add(a)
  // Conflicting labels can occupy the same quantized cell. Try each site once.
  const tried = new Set<City>()
  for (;;) {
    let farthest = -1
    for (let i = 0; i < cities.length; i++) {
      if (owner[i].tz !== cities[i].tz && !tried.has(cities[i]) &&
        (farthest < 0 || best[i] < best[farthest])) farthest = i
    }
    if (farthest < 0) break
    const p = cities[farthest]
    tried.add(p)
    const a = makeAnchor(p.lat, p.lng, p.tz)
    anchors.push(a)
    add(a)
  }

  // Only towns owned by a removed site need a new nearest neighbour.
  for (let j = anchors.length - 1; j >= 0; j--) {
    const site = anchors[j]
    if (site.pinned) continue
    const replacements = new Map<number, Anchor>()
    let redundant = true
    for (let i = 0; i < cities.length; i++) {
      if (owner[i] !== site) continue
      const p = cities[i]
      let score = -2, next: Anchor | undefined
      for (const a of anchors) {
        if (a === site) continue
        const dot = p.x * a.x + p.y * a.y + p.z * a.z
        if (dot > score) { score = dot; next = a }
      }
      if (!next || next.tz !== p.tz) {
        redundant = false
        break
      }
      replacements.set(i, next)
    }
    if (!redundant) continue
    anchors.splice(j, 1)
    for (const [i, a] of replacements) owner[i] = a
  }
}

function build() {
  const t0 = Date.now()
  const citiesByCC = loadData()

  const singleCC = new Map<string, string>(Object.entries(EXTRA_SINGLE))
  const states = new Map<string, CountryState>()

  for (const [cc, list] of citiesByCC) {
    const counts = new Map<string, number>()
    for (const p of list) counts.set(p.tz, (counts.get(p.tz) ?? 0) + 1)
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])

    if (!MULTI_COUNTRIES.has(cc)) {
      singleCC.set(cc, sorted[0][0])
      continue
    }

    const byTz = new Map<string, City[]>()
    for (const p of list) {
      if (FOREIGN_TYPOS.has(`${cc}|${p.tz}`)) continue
      const arr = byTz.get(p.tz)
      if (arr) arr.push(p)
      else byTz.set(p.tz, [p])
    }

    const anchors: Anchor[] = []
    const pinnedExtras = SPARSE_ANCHORS[cc] ?? []
    const pinnedTzs = new Set(pinnedExtras.map((e) => e.tz))
    for (const [tz, pts] of byTz) {
      if (pinnedTzs.has(tz)) continue
      let sx = 0, sy = 0, sz = 0
      for (const p of pts) {
        const w = Math.log1p(p.pop) + 1
        sx += p.x * w
        sy += p.y * w
        sz += p.z * w
      }
      let best = pts[0], bestD = -2
      for (const p of pts) {
        const d = p.x * sx + p.y * sy + p.z * sz
        if (d > bestD) { bestD = d; best = p }
      }
      anchors.push(makeAnchor(best.lat, best.lng, tz))
    }

    for (const extra of pinnedExtras) {
      anchors.push(makeAnchor(extra.lat, extra.lng, extra.tz, true))
    }

    refine(cc, list, anchors)
    states.set(cc, { list, anchors })
  }

  // Add polar / remote multi-timezone territories absent from cities500.txt (AQ, UM).
  for (const [cc, extras] of Object.entries(SPARSE_ANCHORS)) {
    if (states.has(cc)) continue
    states.set(cc, {
      list: [],
      anchors: extras.map((e) => makeAnchor(e.lat, e.lng, e.tz, true)),
    })
  }

  const totalAnchors = [...states.values()].reduce((s, st) => s + st.anchors.length, 0)

  // Build Layer 1: (country, normalizedRegion) -> tz for verified single-zone admin1s.
  const regionMap = new Map<string, Map<string, string>>()
  for (const cc of REGION_COUNTRIES) {
    const st = states.get(cc)
    if (!st) continue
    const byReg = new Map<string, Map<string, number>>()
    for (const p of st.list) {
      if (!p.region || FOREIGN_TYPOS.has(`${cc}|${p.tz}`)) continue
      const rn = normRegion(p.region)
      let m = byReg.get(rn)
      if (!m) { m = new Map(); byReg.set(rn, m) }
      m.set(p.tz, (m.get(p.tz) ?? 0) + 1)
    }
    // Note: AU Western Australia contains Eucla (sparse anchor), so skip WA in Layer 1
    // so Eucla coordinates resolve to Australia/Eucla via Layer 2 (and Perth/rest of WA
    // already resolve 100% accurately via Layer 2!).
    const ccRegions = new Map<string, string>()
    for (const [rn, m] of byReg) {
      if (m.size !== 1) continue
      if (cc === "AU" && rn === "western australia") continue
      const [tz] = m.keys()
      ccRegions.set(rn, tz)
      for (const alias of REGION_ALIASES[cc]?.[rn] ?? []) {
        ccRegions.set(alias, tz)
      }
    }
    if (ccRegions.size) regionMap.set(cc, ccRegions)
  }

  // Collect and prefix-pack all referenced IANA timezones.
  const zoneSet = new Set<string>(singleCC.values())
  for (const st of states.values()) for (const a of st.anchors) zoneSet.add(a.tz)
  for (const m of regionMap.values()) for (const tz of m.values()) zoneSet.add(tz)

  const byPrefix = new Map<string, string[]>()
  for (const z of [...zoneSet].sort()) {
    const slash = z.indexOf("/")
    const prefix = z.slice(0, slash)
    const rest = z.slice(slash + 1)
    const arr = byPrefix.get(prefix)
    if (arr) arr.push(rest)
    else byPrefix.set(prefix, [rest])
  }

  const orderedZones: string[] = []
  const zoneGroups: string[] = []
  for (const [prefix, rests] of [...byPrefix.entries()].sort()) {
    rests.sort()
    zoneGroups.push(`${prefix}:${rests.join(",")}`)
    for (const r of rests) orderedZones.push(`${prefix}/${r}`)
  }
  const zoneId = new Map(orderedZones.map((z, i) => [z, i]))
  const zoneStr = zoneGroups.join("|")

  // Pack SINGLE countries grouped by zoneId: "zoneId:CC,CC|..."
  const singleByZone = new Map<number, string[]>()
  for (const [cc, tz] of singleCC) {
    const id = zoneId.get(tz)!
    const arr = singleByZone.get(id)
    if (arr) arr.push(cc)
    else singleByZone.set(id, [cc])
  }
  const singleStr = [...singleByZone.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, ccs]) => `${id.toString(36)}:${ccs.sort().join("")}`)
    .join("|")

  // Pack REGION overrides grouped by (country, zoneId): "CC|z:r1,r2;z:r3\n..."
  const regionStr = [...regionMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cc, m]) => {
      const byZ = new Map<number, string[]>()
      for (const [rn, tz] of m) {
        const id = zoneId.get(tz)!
        const arr = byZ.get(id)
        if (arr) arr.push(rn)
        else byZ.set(id, [rn])
      }
      const groups = [...byZ.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([id, rns]) => `${id.toString(36)}:${rns.sort().join(",")}`)
        .join(";")
      return `${cc}|${groups}`
    })
    .join("\n")

  // Pack ANCHORS as delta-zigzag varint binary -> base64.
  const multiOrder = [...states.keys()].sort()
  const bytes: number[] = []
  const pushU = (v: number) => {
    while (v >= 0x80) { bytes.push((v & 0x7f) | 0x80); v >>>= 7 }
    bytes.push(v)
  }
  const pushS = (v: number) => pushU(v >= 0 ? v * 2 : -v * 2 - 1)

  for (const cc of multiOrder) {
    const st = states.get(cc)!
    const byZ = new Map<number, Anchor[]>()
    for (const a of st.anchors) {
      const id = zoneId.get(a.tz)!
      const arr = byZ.get(id)
      if (arr) arr.push(a)
      else byZ.set(id, [a])
    }
    const groups = [...byZ.entries()].sort((a, b) => a[0] - b[0])
    pushU(groups.length)
    let prevZ = 0
    for (const [id, arr] of groups) {
      arr.sort((a, b) => a.qlng - b.qlng || a.qlat - b.qlat)
      pushU(id - prevZ)
      prevZ = id
      pushU(arr.length)
      let pl = 0, pg = 0
      for (const a of arr) {
        pushS(a.qlat - pl)
        pushS(a.qlng - pg)
        pl = a.qlat
        pg = a.qlng
      }
    }
  }
  const anchorB64 = Buffer.from(bytes).toString("base64")
  const multiCodes = multiOrder.join("")

  const tsSource = `// Generated by packages/core/build/timezones.ts — do not edit by hand.
// Zero-dependency synchronous offline IANA timezone resolver.

type Anchors = { xyz: Float64Array; tz: Uint16Array }

const RAD = Math.PI / 180
const INV_SCALE = 1 / ${COORD_SCALE}

const Z_DATA = ${JSON.stringify(zoneStr)}
const S_DATA = ${JSON.stringify(singleStr)}
const R_DATA = ${JSON.stringify(regionStr)}
const C_DATA = ${JSON.stringify(multiCodes)}
const A_DATA = ${JSON.stringify(anchorB64)}

let zones: string[] | undefined
let single: Map<string, number> | undefined
let regions: Map<string, Map<string, number>> | undefined
let anchors: Map<string, Anchors> | undefined
let lastCountry: string, lastRegion: string, lastZone: string

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function init(): void {
  zones = []
  for (const group of Z_DATA.split("|")) {
    const colon = group.indexOf(":")
    const prefix = group.slice(0, colon + 1).replace(":", "/")
    for (const name of group.slice(colon + 1).split(",")) zones.push(prefix + name)
  }

  single = new Map()
  for (const group of S_DATA.split("|")) {
    const colon = group.indexOf(":")
    const id = parseInt(group.slice(0, colon), 36)
    const codes = group.slice(colon + 1)
    for (let i = 0; i < codes.length; i += 2) single.set(codes.slice(i, i + 2), id)
  }

  regions = new Map()
  for (const line of R_DATA.split("\\n")) {
    const bar = line.indexOf("|")
    const cc = line.slice(0, bar)
    const map = new Map<string, number>()
    for (const entry of line.slice(bar + 1).split(";")) {
      const colon = entry.indexOf(":")
      const id = parseInt(entry.slice(0, colon), 36)
      for (const name of entry.slice(colon + 1).split(",")) map.set(name, id)
    }
    regions.set(cc, map)
  }

  anchors = new Map()
  const raw = decodeBase64(A_DATA)
  let pos = 0
  const readU = (): number => {
    let val = 0, shift = 0
    while (true) {
      const b = raw[pos++]
      val |= (b & 0x7f) << shift
      if (b < 0x80) return val
      shift += 7
    }
  }
  const readS = (): number => {
    const u = readU()
    return (u & 1) ? -(u >>> 1) - 1 : u >>> 1
  }

  for (let ci = 0; ci < C_DATA.length; ci += 2) {
    const cc = C_DATA.slice(ci, ci + 2)
    const groupCount = readU()
    const sites: { x: number; y: number; z: number; id: number }[] = []
    let prevZ = 0
    for (let g = 0; g < groupCount; g++) {
      const id = prevZ + readU()
      prevZ = id
      const count = readU()
      let pl = 0, pg = 0
      for (let k = 0; k < count; k++) {
        pl += readS()
        pg += readS()
        const rlat = pl * INV_SCALE * RAD
        const rlng = pg * INV_SCALE * RAD
        const clat = Math.cos(rlat)
        sites.push({ x: clat * Math.cos(rlng), y: clat * Math.sin(rlng), z: Math.sin(rlat), id })
      }
    }
    sites.sort((a, b) => a.z - b.z)
    const xyz = Float64Array.from(sites.flatMap(p => [p.x, p.y, p.z]))
    anchors.set(cc, { xyz, tz: Uint16Array.from(sites, p => p.id) })
  }
}

function normalizeRegion(raw: string): string {
  let s = raw.trim().toLowerCase()
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 127) {
      return s.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "")
    }
  }
  return s
}

/**
 * Resolve the IANA timezone (e.g. "America/Los_Angeles", "Asia/Tokyo") offline
 * from an ISO 3166-1 alpha-2 country code, WGS84 coordinates, and optional region.
 * Never throws; returns null for invalid/unknown inputs.
 */
export function timezoneOf(
  country: string,
  lat: number,
  lng: number,
  region?: string | null,
): string | null {
  if (typeof country !== "string" || !country) return null
  if (country === lastCountry && region === lastRegion) return lastZone
  if (!zones) init()

  let cc = country
  let singleId = single!.get(cc)
  if (singleId !== undefined) return zones![singleId]

  let table = anchors!.get(cc)
  if (!table) {
    cc = country.trim().toUpperCase()
    if (cc.length !== 2) return null
    singleId = single!.get(cc)
    if (singleId !== undefined) return zones![singleId]
    table = anchors!.get(cc)
    if (!table) return null
  }

  if (typeof region === "string" && region.length > 0) {
    const ccRegions = regions!.get(cc)
    if (ccRegions) {
      const id = ccRegions.get(normalizeRegion(region))
      if (id !== undefined) {
        // Only a verified single-zone region is safe to reuse along a track.
        lastCountry = country
        lastRegion = region
        lastZone = zones![id]
        return lastZone
      }
    }
  }

  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90
  ) {
    return null
  }

  const rlat = lat * RAD
  const rlng = lng * RAD
  const clat = Math.cos(rlat)
  const qx = clat * Math.cos(rlng)
  const qy = clat * Math.sin(rlng)
  const qz = Math.sin(rlat)

  const { xyz, tz } = table
  // Search north and south from the query latitude. The z gap alone
  // bounds the chord distance to every remaining site in that direction.
  let lo = 0, hi = tz.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (xyz[3 * mid + 2] < qz) lo = mid + 1
    else hi = mid
  }
  let best = Infinity
  let bestTz = tz[0]
  for (let step = -1; step <= 1; step += 2) {
    for (let i = step < 0 ? lo - 1 : lo; i >= 0 && i < tz.length; i += step) {
      const j = 3 * i
      const dz = qz - xyz[j + 2]
      if (dz * dz > best) break
      const dx = qx - xyz[j], dy = qy - xyz[j + 1]
      const d = dx * dx + dy * dy + dz * dz
      if (d < best) {
        best = d
        bestTz = tz[i]
      }
    }
  }
  return zones![bestTz]
}
`

  writeFileSync(outPath, tsSource)
  const rawLen = Buffer.byteLength(tsSource)
  const brLen = brotliCompressSync(Buffer.from(tsSource), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length

  console.log(
    `Built ${outPath} in ${Date.now() - t0}ms: ${orderedZones.length} zones, ` +
    `${singleCC.size} single-tz countries, ${states.size} multi-tz countries, ` +
    `${[...regionMap.values()].reduce((s, m) => s + m.size, 0)} region overrides, ` +
    `${totalAnchors} spatial anchors. Size: ${rawLen} B raw, ${brLen} B brotli.`,
  )
}

// The reverse pack omits small settlements and can give a whole island the
// centre of its municipality. Use the shipped map's region names so a
// nearby town never crosses an admin boundary.
async function buildCoasts() {
  const { open }: typeof import("../../../models/reverse/src/index.ts") =
    await import(new URL("../../../models/reverse/5mb/dist/index.js", import.meta.url).href)
  const map = await open()
  const groups = new Map<string, string[]>()
  const directions = Array.from({ length: 8 }, (_, i) => {
    const angle = i * Math.PI / 4
    return [Math.cos(angle) * 4 / 111.195, Math.sin(angle) * 4 / 111.195]
  })
  for (const [cc, cities] of loadData()) {
    for (const { lat, lng, name } of cities) {
      const hit = map.reverse(lat, lng)
      if (!hit || hit.country !== cc) continue
      const scale = Math.cos(lat * RAD)
      const delta = Math.abs(lng - hit.lng)
      if (hit.match !== "region" && Math.hypot(lat - hit.lat, Math.min(delta, 360 - delta) * scale) * 111.195 < 12) continue
      // At high latitudes even inland settlements can be over 30 km from
      // any mapped town. Elsewhere keep gaps only along open water.
      const isolated = hit.match === "region" && Math.abs(lat) >= 60
      if (!isolated && !directions.some(([dy, dx]) => !map.reverse(lat + dy, (lng + dx / scale + 540) % 360 - 180))) continue
      const key = cc + "|" + hit.region
      const rows = groups.get(key) ?? []
      if (name.includes("|")) throw Error("Unexpected separator in " + name)
      rows.push(`${+lat.toFixed(3)} ${+lng.toFixed(3)} ${name}`)
      groups.set(key, rows)
    }
  }
  const data = Object.fromEntries([...groups].sort().map(([key, rows]) => [key, rows.join("|")]))
  const path = new URL("../../reverse/src/reverse.ts", import.meta.url)
  const source = readFileSync(path, "utf8")
  const marker = "const coastalTowns: Record<string, string> = "
  const start = source.indexOf(marker)
  const end = source.indexOf("\n}", start)
  if (start < 0 || end < 0) throw Error("Missing coastal town table")
  writeFileSync(path, source.slice(0, start) + marker + JSON.stringify(data, null, 2) + source.slice(end + 2))
  console.log(`Built ${groups.size} coastal regions, ${[...groups.values()].flat().length} towns`)
}

if (process.argv.includes("--coasts")) await buildCoasts()
else build()
