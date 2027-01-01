import { readFileSync } from "node:fs"
import { zstdDecompressSync } from "node:zlib"
import { openAtlas, openHouses } from "../../../datasets/v6/reader/street.mjs"

const root = "datasets/v1/houses/"
const dir = root + "photon-261220-e7-atlas"
const townFile = root + "towns/towns.zst"
export const read = name => readFileSync(dir + "/" + name)
export const atlas = () => openAtlas(dir)
export const townSearch = () => openHouses(".", { townOnly: true, readFileSync: () => readFileSync(townFile) })

export function dictionary(name) {
  const index = read(name + ".idx")
  const data = read(name + ".bin")
  const names = []
  for (let i = 8; i < index.length - 16; i += 16) {
    const page = data.subarray(index.readUInt32LE(i), index.readUInt32LE(i + 16))
    names.push(...JSON.parse(zstdDecompressSync(page)))
  }
  return names
}

export function townData() {
  // The offline archive stores columns followed by display names and search keys.
  // A negative reference encodes an alias for the same place as its primary name.
  const raw = zstdDecompressSync(readFileSync(townFile))
  let cursor = 0
  function column(Type, length) {
    const values = new Type(raw.buffer, raw.byteOffset + cursor, length)
    cursor += values.byteLength
    return values
  }
  const [count, keys, headerBytes] = column(Uint32Array, 3)
  const refs = column(Int32Array, keys)
  const lat = column(Int32Array, count)
  const lon = column(Int32Array, count)
  const population = column(Uint32Array, count)
  const region = column(Uint16Array, count)
  const rank = column(Int8Array, count)
  const header = JSON.parse(raw.toString("utf8", cursor, cursor + headerBytes))
  const names = raw.toString("utf8", cursor + headerBytes).split("\n")
  return { count, keys, refs, lat, lon, population, region, rank, header, names }
}
