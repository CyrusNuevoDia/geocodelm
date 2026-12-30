// UV_THREADPOOL_SIZE=16 node models/countries/names/apply.ts <folder with packs> <folder for the renamed ones> [ISO codes, or all there are]
//
// Gives the regions of finished packs the names that the forward and reverse engines use: the second column of
// GeoNames' admin1CodesASCII.txt. Names that searches are matched with stay as they are, so both the choice of an answer
// and its confidence do too. A region that is itself the answer is shown under its new name, because the format has one written form a place.
//
// Packs of East Asia make their names from characters when they're shown, and a stored one would be searched too. Theirs
// get `regions` in the header instead, from the name shown to the right one. It does nothing until the reader uses it, see asia.ts.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { promisify } from "node:util"
import { brotliCompress, constants } from "node:zlib"
import { alphabet, patch, restore, STREAMS, unpatch, type Header, type Stream } from "../engine/format.ts"
import { readStore } from "../rules/asia/format.ts"
import { KINDS, split } from "../rules/asia/kinds.ts"
import { openStore, type Store } from "../rules/asia/read.ts"

const SOURCE = "datasets/packs/engine/source"
const LIMIT = 1_000_000
type Row = { name: string; lat: number; lng: number; code: string; region: string }
type Renamed = { file: Uint8Array; regions: number; changed: [from: string, to: string][]; unknown: string[] }

const names = new Map(readFileSync("datasets/geonames/admin1CodesASCII.txt", "utf8").trimEnd().split("\n").map((l) => l.split("\t").slice(0, 2) as [string, string]))
const rowsOf = (country: string): Row[] =>
  readFileSync(`${SOURCE}/${country}.tsv`, "utf8").trimEnd().split("\n").map((l) => l.split("\t")).map((c) => ({ name: c[1], lat: +c[4], lng: +c[5], code: c[7], region: c[10] }))
const lines = (text: string) => new Map(text ? text.split("\n").map((l) => l.split("\t") as [string, string]) : [])
const commonest = (list: string[]) => {
  const times = Map.groupBy(list, (n) => n)
  return [...times].reduce<[string, number]>((a, [n, all]) => (all.length > a[1] ? [n, all.length] : a), ["", 0])
}

const isAsian = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, 4)) === "ASIA"
export const rename = (bytes: Uint8Array): Renamed => (isAsian(bytes) ? renameAsian(bytes) : renamePlain(bytes))

function renamePlain(bytes: Uint8Array): Renamed {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const start = 4 + view.getUint32(0, true)
  const header: Header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, start)))
  const { country, areas, towns, step } = header
  const streams = {} as Record<Stream, Uint8Array>
  let at = start
  STREAMS.forEach((name, i) => (streams[name] = bytes.subarray(at, (at += header.sizes[i] ?? 0))))
  const numbers = (from: Uint8Array, count: number) => {
    let p = 0
    return Array.from({ length: count }, () => {
      let z = from[p++]
      if (z === 255) z = from[p++] | (from[p++] << 8)
      return z & 1 ? -(z + 1) / 2 : z / 2
    })
  }

  // The regions are the areas right below the country, and everything until the next one lies in them.
  const [dy, dx] = [numbers(streams.areaLat, areas), numbers(streams.areaLng, areas)]
  const [ys, xs, regionOf, path] = [[] as number[], [] as number[], [] as number[], [0]]
  for (let i = 0; i < areas; i++) {
    const depth = streams.depth[i]
    path[depth] = i
    const parent = depth ? path[depth - 1] : -1
    ys.push(dy[i] + (depth ? ys[parent] : 0))
    xs.push(dx[i] + (depth ? xs[parent] : 0))
    regionOf.push(depth ? path[1] : 0)
  }

  // Which of GeoNames' regions each one is: what its own record says, or else the towns in it. The builder's rounding is repeated, so places meet exactly.
  const spot = (y: number, x: number) => y * 100_000 + x
  const spots = Map.groupBy(rowsOf(country), (r) => spot(Math.round((r.lat - header.lat) / 0.01), Math.round((((r.lng - header.lng + 540) % 360) - 180) / step)))
  const codesIn = new Map<number, string[]>()
  const [ty, tx] = [numbers(streams.lat, towns), numbers(streams.lng, towns)]
  for (let t = 0; t < towns; t++) {
    const area = streams.areaLow[t] | (streams.areaHigh[t] << 8) | ((streams.areaTop[t] ?? 0) << 16)
    if (!regionOf[area]) continue
    const codes = [...new Set((spots.get(spot(ys[area] + ty[t], xs[area] + tx[t])) ?? []).map((r) => r.region))]
    if (codes.length === 1) codesIn.get(regionOf[area])?.push(codes[0]) ?? codesIn.set(regionOf[area], codes)
  }

  const [forms, joins] = [lines(header.forms), lines(header.joins)]
  const { decode } = alphabet(header.alphabet)
  const keys: string[] = []
  for (let i = 0, p = 0; i < areas; i++) {
    const end = streams.areaText.indexOf(10, p)
    keys.push(decode(streams.areaText.subarray(p, end)))
    p = end + 1
  }
  const odd = new Map<number, string>()
  const texts = streams.oddText.length ? new TextDecoder().decode(streams.oddText).split("\n") : []
  for (let i = 0, p = 0, number = 0; i < texts.length; i++) {
    for (let shift = 0; ; shift += 7) {
      const byte = streams.oddGap[p++]
      number += (byte & 127) << shift
      if (byte < 128) break
    }
    odd.set(number, texts[i])
  }

  const [changed, unknown]: [[string, string][], string[]] = [[], []]
  const regions = keys.flatMap((_, i) => (streams.depth[i] === 1 ? [i] : []))
  for (const region of regions) {
    const plain = restore(keys[region], forms, joins)
    const now = odd.has(region) ? unpatch(plain, odd.get(region)!) : plain
    const records = (spots.get(spot(ys[region], xs[region])) ?? []).filter((r) => r.code === "ADM1")
    const inside = commonest(codesIn.get(region) ?? [])
    const code = (records.length === 1 ? records[0] : records.find((r) => r.name === now))?.region ?? (inside[1] * 2 > (codesIn.get(region)?.length ?? 0) ? inside[0] : "")
    const name = names.get(`${country}.${code}`)
    if (!name) unknown.push(now)
    if (!name || name === now) continue
    changed.push([now, name])
    if (name === plain) odd.delete(region)
    else odd.set(region, patch(plain, name))
  }
  if (!changed.length) return { file: bytes, regions: regions.length, changed, unknown }

  const gaps: number[] = []
  const sorted = [...odd].sort((a, b) => a[0] - b[0])
  sorted.forEach(([place], i) => {
    for (let gap = place - (i ? sorted[i - 1][0] : 0); ; gap >>= 7) {
      gaps.push(gap < 128 ? gap : (gap & 127) | 128)
      if (gap < 128) break
    }
  })
  const parts = STREAMS.map((s) => (s === "oddGap" ? Uint8Array.from(gaps) : s === "oddText" ? Buffer.from(sorted.map(([, text]) => text).join("\n")) : streams[s]))
  // Older packs have fewer streams, and theirs must stay that way.
  const sizes = parts.map((p) => p.length).slice(0, header.sizes.length)
  const head = Buffer.from(JSON.stringify({ ...header, sizes }))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(head.length)
  return { file: Buffer.concat([length, head, ...parts]), regions: regions.length, changed, unknown }
}

function renameAsian(bytes: Uint8Array): Renamed {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  const store = readStore(buffer)
  const { country, level, lat, lng } = store
  const nameOf = shownBy(store)
  const rows = rowsOf(country).filter((r) => r.code === (country === "TW" ? "ADM2" : "ADM1"))
  const [changed, unknown]: [[string, string][], string[]] = [[], []]
  let regions = 0
  for (let id = 0; id < level.length; id++) {
    if (level[id] !== 1) continue
    regions++
    const now = nameOf(id)
    const far = (r: Row) => Math.hypot(r.lat - lat[id], (r.lng - lng[id]) * Math.cos((r.lat * Math.PI) / 180))
    const record = rows.reduce((a, b) => (far(b) < far(a) ? b : a))
    const name = names.get(`${country}.${record.region}`)
    if (!name) unknown.push(now)
    else if (name !== now) changed.push([now, name])
  }
  if (!changed.length) return { file: bytes, regions, changed, unknown }
  const start = 8 + new DataView(buffer).getUint32(4, true)
  const head = Buffer.from(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(bytes.subarray(8, start))), regions: Object.fromEntries(changed) }))
  const length = Buffer.alloc(4)
  length.writeUInt32LE(head.length)
  return { file: Buffer.concat([bytes.subarray(0, 4), length, head, bytes.subarray(start)]), regions, changed, unknown }
}

/** The name `find` in models/countries/rules/asia/open.ts shows for a place, which it doesn't export. */
function shownBy(store: Store) {
  const { say } = openStore(store)
  return (id: number) => {
    const [first] = store.local(id)
    const { stem, kind } = first ? split(first, store.country) : { stem: "", kind: -1 }
    const shown = kind >= 0 ? KINDS[store.country][kind].shown : ""
    const said = stem.length > 1 ? stem : (first ?? "")
    return (store.latin(id) || say(said).replace(/^./, (c) => c.toUpperCase())) + (stem.length > 1 || store.latin(id) ? shown : "")
  }
}

/** Brotli's size jumps by thousands of bytes with where things lie, so a pack that no longer fits gets the number of spaces behind its header that packs best. */
async function fit(file: Uint8Array, size: number) {
  const at = isAsian(file) ? 4 : 0 // where the header's length is
  const header = new DataView(file.buffer, file.byteOffset).getUint32(at, true)
  let best = { file, size }
  for (let from = 1; from <= 64 && best.size > LIMIT; from += 16) {
    const tries = await Promise.all(Array.from({ length: 16 }, async (_, i) => {
      const length = Buffer.alloc(4)
      length.writeUInt32LE(header + from + i)
      const padded = Buffer.concat([file.subarray(0, at), length, file.subarray(at + 4, at + 4 + header), Buffer.alloc(from + i, " "), file.subarray(at + 4 + header)])
      return { file: padded as Uint8Array, size: await sizeOf(padded) }
    }))
    best = [best, ...tries].reduce((a, b) => (b.size < a.size ? b : a))
  }
  return best
}

const squeeze = promisify(brotliCompress) as (file: Uint8Array, options: object) => Promise<Uint8Array>
const sizeOf = async (file: Uint8Array) => (await squeeze(file, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: file.length } })).length

if (import.meta.main) {
  const [from, to, ...asked] = process.argv.slice(2)
  mkdirSync(to, { recursive: true })
  const countries = asked.length ? asked : readdirSync(from).flatMap((f) => f.match(/^([A-Z]{2})\.bin$/)?.[1] ?? []).sort()
  await Promise.all(countries.map(async (country) => {
    const old = readFileSync(`${from}/${country}.bin`)
    if (!existsSync(`${SOURCE}/${country}.tsv`)) return void console.log(JSON.stringify({ country, failed: "no source" }))
    const { file, regions, changed, unknown } = rename(old)
    const [before, plain] = await Promise.all([sizeOf(old), sizeOf(file)])
    const { file: fitted, size: after } = plain > LIMIT && file !== old ? await fit(file, plain) : { file, size: plain }
    writeFileSync(`${to}/${country}.bin`, fitted)
    console.log(JSON.stringify({ country, regions, changed: changed.length, before, plain: plain === after ? undefined : plain, after, over: after > LIMIT || undefined, unknown, names: changed.map((c) => c.join(" > ")) }))
  }))
}
