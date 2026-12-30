import { lookup } from "./common.js"
import { makePrint } from "./sight-key.js"
export function openSights(bytes) {
  const start = bytes.indexOf(10) + 1
  const [countries, count, words, endings, table] = JSON.parse(new TextDecoder().decode(bytes.subarray(0, start)))
  const print = makePrint({ words, endings })
  const view = new DataView(bytes.buffer, bytes.byteOffset + start)
  // Each point's coordinate deltas restart at the country's boundary.
  const lat = new Int16Array(count), lng = new Int16Array(count), cc = new Uint8Array(count)
  let p = start, id = 0
  function delta() {
    let n = bytes[p++]
    if (n >= 128) n = (n & 127) + bytes[p++] * 128
    return (n >>> 1) ^ -(n & 1)
  }
  for (const [, size] of countries) {
    let a = 0
    for (let j = 0; j < size; j++) lat[id++] = a += delta()
  }
  id = 0
  for (let i = 0; i < countries.length; i++) {
    let b = 0
    for (let j = 0; j < countries[i][1]; j++) {
      lng[id] = b = (b + delta() + 34560) % 23040 - 11520
      cc[id++] = i
    }
  }
  const metadata = bytes.subarray(p, p += count)
  const { bits, width } = table
  const ribbon = { ...table, packed: new DataView(bytes.buffer, bytes.byteOffset + p), size: bits + width,
    mask: (1 << bits) - 1, scratch: new Uint32Array(6) }
  return (name) => {
    const k = print(name)
    const id = lookup(ribbon, String.fromCharCode(k, k >>> 16))
    if (id >= 0 && id < count) {
      return {
        name,
        lat: lat[id] / 64,
        lng: lng[id] / 64,
        country: countries[cc[id]][0],
        views: 10 + (metadata[id] >>> 3) / 2,
        kind: metadata[id] & 7,
      }
    }
  }
}
