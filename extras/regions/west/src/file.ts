import { blockOf, codeLengths, columnsIn, decode, encode, hash, rowLat } from "../../../../forward/places/reader.ts"
export { blockOf, codeLengths, columnsIn, encode, hash, rowLat }

/**
 * The data file: a list of regions with their names, and a table of districts, municipalities and villages that has their places but not
 * their names. The table works like the one in forward/places/reader.ts: a name gives some equations over the file's bits, the first few
 * of which are always 0 for a name that's there.
 */
export type Header = { step: number; check: { district: number; village: number }; blocks: number; words: number; parts: Record<string, number> }
export type Region = { country: string; code: string; name: string; keys: string[]; level: 1 | 2; parent: number; lat: number; lng: number; km: number }
export type Spot = { lat: number; lng: number; km: number }

/** Which part of the table a key belongs to: a district by its country, a village by its country, or one of several of a name by its region. */
export const districtKey = (key: string, country: string) => `d${country}${key}`
export const villageKey = (key: string, country: string) => `v${country}${key}`
export const sharedKey = (key: string, country: string, code: string) => `s${country}${code}.${key}`

export const FINER = 2
export const SIZES = [12, 25, 45, 90]
/** Kilometres from the middle of a region to all but its farthest places, in one byte. */
export const toByte = (km: number) => Math.min(255, Math.round(24 * Math.log2(1 + km)))
const fromByte = (byte: number) => 2 ** (byte / 24) - 1

export function openFile(bytes: Uint8Array) {
  if (bytes.byteOffset % 4) bytes = bytes.slice()
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  const text = (b: Uint8Array) => new TextDecoder().decode(b)
  const header: Header = JSON.parse(text(bytes.subarray(4, 4 + size)))
  let at = 4 + size
  const part = (name: string) => bytes.subarray(at, (at += header.parts[name]))

  const regions: Region[] = []
  const lines = text(part("regions")).split("\n")
  const shape = part("shape")
  const count = lines.filter((l) => l.includes("|")).length
  let country = ""
  for (const line of lines) {
    if (!line.includes("|")) { country = line; continue }
    const i = regions.length
    const [code, name, ...keys] = line.split("|")
    const column = (n: number) => shape[count * n + i]
    const level = code.startsWith("+") ? 2 : 1
    const parent = level === 2 ? regions.findIndex((r) => r.country === country && r.level === 1 && r.code === code.slice(1).split("/")[0]) : i
    regions.push({ country, code: level === 2 ? code.slice(1).split("/")[0] : code, name, keys, level, parent: parent < 0 ? i : parent, lat: (column(0) * 256 + column(1)) / 65536 * 180 - 90, lng: (column(2) * 256 + column(3)) / 65536 * 360 - 180, km: fromByte(column(4)) })
  }

  const countries = text(part("countries")).match(/../g) ?? []
  const [counts, rows, columns] = [part("counts"), part("rows"), part("columns")].map((stream) => {
    let i = 0
    return () => { let value = 0; for (let shift = 1; ; shift *= 128) { const b = stream[i++]; value += (b & 127) * shift; if (b < 128) return value } }
  })
  const lengths = part("lengths")
  const sizes = part("sizes")
  at = (at + 3) & ~3
  const x = new Uint32Array(bytes.buffer, bytes.byteOffset + at, header.words)
  const from = new Uint32Array(header.blocks + 1)
  for (let b = 0; b < header.blocks; b++) from[b + 1] = from[b] + sizes[b]
  const cells = new Map<string, { lengths: Uint8Array; row: Uint16Array; column: Uint16Array }>()
  let start = 0
  for (const c of countries) {
    const n = counts()
    const [row, column] = [new Uint16Array(n), new Uint16Array(n)]
    let [r, k] = [0, 0]
    for (let i = 0; i < n; i++) {
      r += rows()
      const change = columns()
      k += change % 2 ? -(change + 1) / 2 : change / 2
      row[i] = r, column[i] = k
    }
    cells.set(c, { lengths: lengths.subarray(start, (start += n)), row, column })
  }

  /** Reads a key's value bit by bit, or gives nothing if its first bits say it isn't there. */
  function bitsOf(key: string, check: number) {
    const [h1, h2] = hash(key)
    const block = blockOf(h1, header.blocks)
    const [start, end] = [from[block], from[block + 1]]
    let [a, b, c, d] = [h1 | 0, h2 | 0, 0x9e3779b9 | 0, 1]
    const next = () => {
      const t = (a + b + d++) | 0
      a = b ^ (b >>> 9)
      b = (c + (c << 3)) | 0
      c = (((c << 21) | (c >>> 11)) + t) | 0
      return t
    }
    for (let i = 0; i < 8; i++) next()
    const bit = () => {
      let sum = 0
      for (let i = start; i < end; i++) sum ^= next() & x[i]
      sum ^= sum >>> 16
      sum ^= sum >>> 8
      sum ^= sum >>> 4
      return (0x6996 >>> (sum & 15)) & 1
    }
    for (let i = 0; i < check; i++) if (bit()) return
    return bit
  }

  function spot(key: string, country: string, isDistrict: boolean): Spot | undefined {
    const own = cells.get(country)
    const bit = own && bitsOf(key, isDistrict ? header.check.district : header.check.village)
    if (!own || !bit) return
    const cell = decode(own.lengths, bit)
    if (cell >= own.row.length) return
    const [row, column] = [own.row[cell], own.column[cell]]
    let [down, across, km] = [0.5, 0.5, 8]
    if (isDistrict) {
      const read = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bit(); return v }
      ;[down, across] = [(read(1) + 0.5) / FINER, (read(1) + 0.5) / FINER]
      km = SIZES[read(2)]
    }
    return { lat: rowLat(row, header.step) + (down - 0.5) * header.step, lng: ((column + across) * 360) / columnsIn(row, header.step) - 180, km }
  }

  return {
    regions, countries,
    district: (key: string, country: string) => spot(districtKey(key, country), country, true),
    village: (key: string, country: string) => spot(villageKey(key, country), country, false),
    shared: (key: string, country: string, code: string) => spot(sharedKey(key, country, code), country, false),
  }
}
export type File = ReturnType<typeof openFile>
