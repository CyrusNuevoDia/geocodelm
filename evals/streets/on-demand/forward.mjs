import { zstdDecompressSync } from "node:zlib"
import { hash, words } from "./keys.mjs"
import { pages } from "./tiles.mjs"

const files = [
  "e6827c7004fa7264",
  "96879759e3ff50a2",
  "153e6fb6fa117da6",
  "4a6b81f344bddd47",
  "b9b49c0b766337d3",
  "89b1aadba617c4c3",
  "0b2f00d94d2d98cc",
  "2ae9f366106cde96",
]
const size = 20480

export function decode(data, wantedCity) {
  let at = 0
  function uint() {
    let value = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = data.readUInt8(at++)
      value |= (byte & 127) << shift
      if (byte < 128) return value >>> 0
    }
    throw Error("Invalid address value")
  }
  function string() {
    const length = uint()
    const start = at
    at += length
    return data.toString("utf8", start, at)
  }
  function delta() {
    const n = uint()
    return (n >>> 1) ^ -(n & 1)
  }
  let x = 0, y = 0, street, city, postcode
  const rows = []
  while (at < data.length) {
    const flags = data[at++]
    if (flags & 4) {
      street = string()
      city = string()
      x = y = 0
    }
    if (flags & 8) postcode = string()
    const n = uint()
    const number = n ? n - 1 : string()
    x = (x + delta()) | 0
    y = (y + delta()) | 0
    if (wantedCity !== undefined && city !== wantedCity) continue
    rows.push({
      lon: x / 1e7, lat: y / 1e7, number: String(number),
      street: flags & 2 ? "" : street, place: flags & 2 ? street : "",
      city, postcode, node: !!(flags & 1),
    })
  }
  return rows
}

export function blocks(load) {
  return (text, city) => load((hash(city, 377) ^ words(text)) & 131071, city)
}

export async function readBlock(download, id) {
  const key = "v6/houses/forward-" + files[id >>> 14] + ".bin"
  const block = Buffer.from(await download(key, { offset: (id & 16383) * size, length: size }))
  return zstdDecompressSync(block.subarray(2, 2 + block.readUInt16LE()), { maxOutputLength: 16 << 20 })
}

export function forward(download, context) {
  // A bucket contains thousands of unrelated addresses. Cache its binary
  // representation and materialize only rows in the requested city.
  const block = blocks(pages(16, context, id => readBlock(download, id), 512 << 10))
  return (text, city) => decode(block(text, city), city)
}
