// node --max-old-space-size=20000 extras/regions/west/build/build.ts <out folder> <KB> [<KB> ...]
//
// Writes west-<KB>.bin for each size: the regions, then as many districts, municipalities and villages as fit after brotli.
// Reads data/regions/west-build/areas.tsv, the class A rows of GeoNames' full list for these countries (see NOTES.md).
import { execFileSync } from "node:child_process"
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism, tmpdir } from "node:os"
import { resolve } from "node:path"
import { createInterface } from "node:readline"
import { brotliCompressSync, constants } from "node:zlib"
import { distanceKm, loadPlaces, loadRegions } from "../../../../bench/places.ts"
import { blockOf, codeLengths, columnsIn, districtKey, encode, FINER, hash, type Header, sharedKey, SIZES, toByte, villageKey } from "../src/file.ts"
import { apart, key } from "../src/letters.ts"
import { area } from "../src/words.ts"

const [out, ...budgets] = process.argv.slice(2)
if (!out || !budgets.length) throw new Error("usage: build.ts <out folder> <KB> [<KB> ...]")
const root = resolve(import.meta.dirname, "../../../..")
const COUNTRIES = "CA MX GT BZ SV HN NI CR PA CU DO HT JM PR TT BB BS LC VC GD DM KN AG GP MQ GF AW CW GY SR BR AR BO CL CO EC PE PY UY VE GL BM KY AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA XK".split(" ")
/** Where people name the second level in an address and not the first. */
const SECOND = new Set(["FR", "ES", "IT", "GB", "IE", "BE", "GR"])
const [STEP, CHECK] = [0.3, { district: 6, village: 4 }]
const EQUATIONS = 1200
const SAME = 25
const wanted = new Set(COUNTRIES)
const say = (text: string) => console.log(`${(performance.now() / 1000).toFixed(0)} s  ${text}`)
const hashOf = (text: string) => { const [a, b] = hash(text); return a * 2 ** 21 + (b >>> 11) }

type Town = { name: string; key: string; other: string[]; lat: number; lng: number; country: string; first: string; second: string; third: string; seat: boolean }
const towns: Town[] = []
/** How many settlements of the world bear each name. */
const borne = new Map<string, number>()
const ownScript = (country: string) => (/^(RU|UA|BG|BY|MK|RS)$/.test(country) ? /^[\p{Script=Cyrillic}\p{M}\s'’\-.()0-9]+$/u : country === "GR" || country === "CY" ? /^[\p{Script=Greek}\p{M}\s'’\-.()0-9]+$/u : undefined)
for await (const line of createInterface({ input: createReadStream(`${root}/data/geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (/^PPL[QWH]|^PPLCH/.test(c[7])) continue
  if (!wanted.has(c[8])) continue
  const native = ownScript(c[8])
  const names = c[3].split(",")
  const local = native ? names.find((n) => native.test(n)) : undefined
  const own = key(c[1])
  towns.push({ name: c[1], key: local ? key(local) : own, other: local && key(local) !== own ? [own] : [], lat: +c[4], lng: +c[5], country: c[8], first: c[10], second: c[11], third: c[12], seat: /^PPL[AC]/.test(c[7]) })
}
for (const t of towns) borne.set(t.key, (borne.get(t.key) ?? 0) + 1)
say(`${towns.length} settlements`)

const cities = new Map<string, { lat: number; lng: number }[]>()
for (const p of loadPlaces()) {
  if (!wanted.has(p.country)) continue
  for (const k of new Set([p.name, p.ascii, ...p.aliases].map(key))) {
    const id = `${p.country}${k}`
    cities.set(id, [...(cities.get(id) ?? []), p])
  }
}
type Point = { lat: number; lng: number }
const near = (p: Point, all: Point[] | undefined, km = SAME) => !!all?.some((q) => Math.abs(q.lat - p.lat) < 1 && distanceKm(p.lat, p.lng, q.lat, q.lng) <= km)

/** The middle of each area and how far it reaches, from its settlements. */
const members = new Map<string, Town[]>()
for (const t of towns)
  for (const id of new Set([`${t.country}.${t.first}`, `${t.country}.${t.first}.${t.second}`, `${t.country}.${t.first}.${t.second}.${t.third}`])) {
    const list = members.get(id)
    if (list) list.push(t)
    else members.set(id, [t])
  }
function shapeOf(id: string, fallback?: Point) {
  const all = members.get(id)
  if (!all || all.length < 3) return fallback && { ...fallback, km: 10 }
  const middle = (of: number[]) => { const s = of.toSorted((a, b) => a - b); return (s[Math.floor(s.length * 0.1)] + s[Math.floor(s.length * 0.9)] + 2 * s[s.length >> 1]) / 4 }
  const [lat, lng] = [middle(all.map((t) => t.lat)), middle(all.map((t) => t.lng))]
  const far = all.map((t) => distanceKm(lat, lng, t.lat, t.lng)).sort((a, b) => a - b)
  return { lat, lng, km: far[Math.floor(far.length * 0.97)] }
}

// The regions, whose names are in the file as text.
const areas = readFileSync(`${root}/data/regions/west-build/areas.tsv`, "utf8").trimEnd().split("\n").map((l) => l.split("\t"))
const firstNames = loadRegions()
/** Names an area goes by: its own, those in its own script, and those that several lists agree on or that say what sort of area it is. */
function namesOf(row: string[]) {
  const native = ownScript(row[8])
  const counted = new Map<string, number>()
  const add = (name: string, points: number) => {
    const { core, marked } = area(name)
    const k = key(core)
    if (k.length > 1) counted.set(k, (counted.get(k) ?? 0) + points + +marked)
  }
  add(row[1], 100)
  const code = firstNames.get(`${row[8]}.${row[10]}`)
  if (row[7] === "ADM1" && code) add(code, 100)
  for (const other of row[3].split(",")) {
    if (!other || /^[A-Z.\d-]{1,6}$/.test(other)) continue
    if (native?.test(other)) add(other, 20)
    else if (/^[\p{Script=Latin}\p{M}\s'’\-.()]+$/u.test(other)) add(other, 1)
  }
  const kept: string[] = []
  // The reader allows for one wrong letter in long names, so near copies needn't be there.
  for (const [k] of [...counted].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])) if (kept.length < 5 && !kept.some((o) => o.length > 6 && apart(o, k, 1) < 2)) kept.push(k)
  return kept
}
const lines: string[] = []
const shapes: { lat: number; lng: number; km: number }[] = []
const inText = new Set<string[]>()
for (const country of COUNTRIES) {
  const rows = areas.filter((r) => r[8] === country && (r[7] === "ADM1" || (r[7] === "ADM2" && SECOND.has(country)))).sort((a, b) => (a[7] < b[7] ? -1 : a[7] > b[7] ? 1 : a[10] < b[10] ? -1 : 1))
  lines.push(country)
  for (const r of rows) {
    const shape = shapeOf(r[7] === "ADM1" ? `${country}.${r[10]}` : `${country}.${r[10]}.${r[11]}`, { lat: +r[4], lng: +r[5] })
    if (!shape) continue
    inText.add(r)
    const name = (r[7] === "ADM1" && firstNames.get(`${country}.${r[10]}`)) || r[1]
    const keys = namesOf(r)
    const own = key(area(name).core)
    lines.push([r[7] === "ADM1" ? r[10] : `+${r[10]}/`, name, ...keys.filter((k) => k !== own)].join("|"))
    shapes.push(shape)
  }
}
const shape = new Uint8Array(shapes.length * 5)
shapes.forEach((s, i) => {
  const [lat, lng] = [Math.round(((s.lat + 90) / 180) * 65536), Math.round(((s.lng + 180) / 360) * 65536)]
  ;[lat >> 8, lat & 255, lng >> 8, lng & 255, toByte(s.km)].forEach((v, n) => (shape[shapes.length * n + i] = v))
})
say(`${shapes.length} regions as text, ${lines.join("\n").length} bytes`)

// Everything else, in the order in which it's kept.
type Entry = { key: string; country: string; lat: number; lng: number; km?: number; tier: number; order: number }
const entries = new Map<string, Entry>()
const add = (e: Omit<Entry, "order">) => {
  const held = entries.get(e.key)
  if (!held || held.tier > e.tier) entries.set(e.key, { ...e, order: hashOf(e.key) })
}
/** Districts wider than this are kept with their size. Smaller ones and municipalities are places like any village. */
const WIDE = 15
const districts = new Map<string, { row: string[]; shape: Point & { km: number } }[]>()
const seats: Town[] = []
for (const r of areas) {
  if (inText.has(r) || !wanted.has(r[8]) || !/^ADM[1234]$/.test(r[7])) continue
  const id = [r[8], r[10], r[11], r[12]].slice(0, +r[7][3] + 1).join(".")
  const shape = (r[7] !== "ADM4" && shapeOf(id, { lat: +r[4], lng: +r[5] })) || { lat: +r[4], lng: +r[5], km: 8 }
  for (const k of namesOf(r).slice(0, 2)) {
    const known = cities.get(`${r[8]}${k}`)
    // Where a town of cities500 has the same name, asking the forward package for it does as well.
    if (k.length < 3 || near(shape, known, 20)) continue
    if (shape.km <= WIDE || known) { seats.push({ name: r[1], key: k, other: [], lat: shape.lat, lng: shape.lng, country: r[8], first: r[10], second: r[11], third: r[12], seat: true }); continue }
    const name = districtKey(k, r[8])
    const list = districts.get(name)
    if (list) list.push({ row: r, shape })
    else districts.set(name, [{ row: r, shape }])
  }
}
for (const [name, all] of districts) {
  const [a] = all.sort((a, b) => (a.row[7] < b.row[7] ? -1 : 1))
  // Of several districts of a name none is meant more than another, unless one ranks higher.
  if (all.some((b) => b !== a && b.row[7] === a.row[7] && distanceKm(a.shape.lat, a.shape.lng, b.shape.lat, b.shape.lng) > 40)) continue
  add({ key: name, country: a.row[8], ...a.shape, tier: 0 })
}
say(`${entries.size} wide districts and ${seats.length} names of municipalities that cities500 has no town for`)
const groups = new Map<string, Town[]>()
for (const t of [...seats, ...towns]) for (const k of [t.key]) {
  if (k.length < 2) continue
  const id = `${t.country}${k}`
  const list = groups.get(id)
  if (list) list.push(t)
  else groups.set(id, [t])
}
const LONE = +(process.env.LONE ?? 3)
let [lone, shared, several] = [0, 0, 0]
for (const [id, all] of groups) {
  const [country, k] = [id.slice(0, 2), id.slice(2)]
  const known = cities.get(id)
  const [first] = all
  const municipal = all.some((t) => t.seat)
  if (all.every((t) => distanceKm(first.lat, first.lng, t.lat, t.lng) <= SAME)) {
    if (known && near(first, known)) continue
    if (!known) { add({ key: villageKey(k, country), country, lat: first.lat, lng: first.lng, tier: municipal ? 1 : (borne.get(k) ?? 0) > 1 ? 2 : LONE }); lone++; continue }
  }
  const byRegion = new Map<string, Town[]>()
  for (const t of all) byRegion.set(t.first, [...(byRegion.get(t.first) ?? []), t])
  for (const [code, list] of byRegion) {
    const [a] = list
    if (!list.every((t) => distanceKm(a.lat, a.lng, t.lat, t.lng) <= SAME)) { several++; continue }
    if (near(a, known)) continue
    add({ key: sharedKey(k, country, code), country, lat: a.lat, lng: a.lng, tier: list.some((t) => t.seat) ? 1 : 2 })
    shared++
  }
}
say(`${lone} villages by country, ${shared} by region, ${several} left out because their region has two of the name`)
const ordered = [...entries.values()].sort((a, b) => a.tier - b.tier || a.order - b.order)
for (const tier of [0, 1, 2, 3]) say(`tier ${tier}: ${ordered.filter((e) => e.tier === tier).length}`)

const squeeze = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_LGWIN]: 24 } }).length
const varint = (into: number[], value: number) => { for (; value > 127; value = Math.floor(value / 128)) into.push((value % 128) + 128); into.push(value) }
const temporary = `${tmpdir()}/west-${process.pid}`
mkdirSync(temporary, { recursive: true })
execFileSync("clang", ["-O3", "-march=native", "-pthread", resolve(root, "forward/places/solve.c"), "-o", `${temporary}/solve`])

function pack(n: number) {
  const chosen = ordered.slice(0, n)
  const [counts, rows, columns, lengths]: number[][] = [[], [], [], []]
  const values = new Map<Entry, { bits: bigint; length: number }>()
  for (const country of COUNTRIES) {
    const list = chosen.filter((e) => e.country === country)
    const cellOf = (e: Entry) => { const row = Math.floor((e.lat + 90) / STEP); const across = ((e.lng + 180) / 360) * columnsIn(row, STEP); return { row, column: Math.floor(across), id: row * 65536 + Math.floor(across), down: Math.floor((((e.lat + 90) / STEP) % 1) * FINER), right: Math.floor((across % 1) * FINER) } }
    const cells = new Map<number, number>()
    for (const e of list) { const { id } = cellOf(e); cells.set(id, (cells.get(id) ?? 0) + 1) }
    const order = [...cells.keys()].sort((a, b) => a - b)
    varint(counts, order.length)
    let [row, column] = [0, 0]
    for (const id of order) {
      const [r, c] = [Math.floor(id / 65536), id % 65536]
      varint(rows, r - row)
      varint(columns, c - column < 0 ? (column - c) * 2 - 1 : (c - column) * 2)
      ;[row, column] = [r, c]
    }
    const own = codeLengths(order.map((id) => cells.get(id)!))
    for (const l of own) lengths.push(l)
    const code = new Map(order.map((id, i) => [id, encode(own, i)]))
    for (const e of list) {
      const cell = cellOf(e)
      const { bits, length } = code.get(cell.id)!
      const check = e.km === undefined ? CHECK.village : CHECK.district
      let [value, total] = [BigInt(bits) << BigInt(check), check + length]
      if (e.km !== undefined) {
        const size = SIZES.findIndex((km) => e.km! <= km)
        const kind = size < 0 ? SIZES.length - 1 : size
        for (const bit of [cell.down & 1, cell.right & 1, kind >> 1, kind & 1]) value |= BigInt(bit) << BigInt(total++)
      }
      values.set(e, { bits: value, length: total })
    }
  }
  const equations = [...values.values()].reduce((sum, v) => sum + v.length, 0)
  const blocks = Math.max(1, Math.round(equations / EQUATIONS))
  const hashes = chosen.map((e) => hash(e.key))
  const starts = new Uint32Array(blocks + 1)
  for (const [a] of hashes) starts[blockOf(a, blocks) + 1]++
  for (let b = 0; b < blocks; b++) starts[b + 1] += starts[b]
  const fill = starts.slice()
  const keys = new DataView(new ArrayBuffer(24 * n))
  hashes.forEach(([a, b], i) => {
    const at = 24 * fill[blockOf(a, blocks)]++
    const { bits, length } = values.get(chosen[i])!
    keys.setUint32(at, a, true), keys.setUint32(at + 4, b, true), keys.setUint32(at + 8, length, true), keys.setBigUint64(at + 16, bits, true)
  })
  const [input, output] = [`${temporary}/in`, `${temporary}/out`]
  writeFileSync(input, Buffer.concat([Uint32Array.of(blocks), starts].map((a) => Buffer.from(a.buffer)).concat(Buffer.from(keys.buffer))))
  execFileSync(`${temporary}/solve`, [input, output, String(availableParallelism())])
  const solved = readFileSync(output)
  const sizes = new Uint32Array(solved.buffer.slice(solved.byteOffset, solved.byteOffset + 4 * blocks))
  if (sizes.some((s) => s > 255)) throw new Error("a block is too large for its size byte")
  const x = solved.subarray(4 * blocks)
  const all: Record<string, Uint8Array> = { regions: new TextEncoder().encode(lines.join("\n")), shape, countries: new TextEncoder().encode(COUNTRIES.join("")), counts: Uint8Array.from(counts), rows: Uint8Array.from(rows), columns: Uint8Array.from(columns), lengths: Uint8Array.from(lengths), sizes: Uint8Array.from(sizes) }
  const header: Header = { step: STEP, check: CHECK, blocks, words: x.length / 4, parts: Object.fromEntries(Object.entries(all).map(([name, p]) => [name, p.length])) }
  const head = new TextEncoder().encode(JSON.stringify(header))
  const before = Buffer.concat([Buffer.from(Uint32Array.of(head.length).buffer), head, ...Object.values(all)])
  const file = Buffer.concat([before, Buffer.alloc((4 - (before.length % 4)) % 4), x])
  return { file, about: `${lengths.length} cells, regions ${squeeze(all.regions)} + ${squeeze(shape)} bytes, cells ${squeeze(Buffer.from([...rows, ...columns, ...lengths]))}, ${(equations / n).toFixed(2)} bits a name` }
}

mkdirSync(resolve(root, out), { recursive: true })
for (const kb of budgets.map(Number)) {
  let n = Math.min(ordered.length, Math.max(1, Math.floor(((kb - 25) * 8000) / 15)))
  let made = pack(n)
  for (let tries = 0; tries < 7; tries++) {
    const over = squeeze(made.file) - kb * 1000
    if (over <= 0 && (over > -kb * 6 || n === ordered.length)) break
    n = Math.min(ordered.length, Math.max(1, Math.floor(n - ((over + 200) * 8) / 14)))
    made = pack(n)
  }
  writeFileSync(resolve(root, out, `west-${kb}.bin`), made.file)
  const tiers = [0, 1, 2, 3].map((t) => ordered.slice(0, n).filter((e) => e.tier === t).length)
  say(`west-${kb}.bin: ${n} names (districts and municipalities ${tiers[0]} + ${tiers[1]}, villages ${tiers[2]} + ${tiers[3]}), ${(squeeze(made.file) / 1000).toFixed(1)} KB with brotli. ${made.about}`)
}
