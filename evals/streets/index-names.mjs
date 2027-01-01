// Stream each home record once. Only the build needs the gazetteer.
// Spill compact rows by street so the sort never holds a planet in memory.
import { closeSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs"
import { join } from "node:path"
import { bandFile, entry, height, openBlock, width } from "./blocks.mjs"
import { houseId, streetId } from "./by-name.mjs"
import { numberKey, plain } from "./names.mjs"
import { root } from "./data.mjs"
import { fileHash, hash, json, save } from "./identity.mjs"

function localities() {
  const names = new Map()
  const path = "datasets/geonames/cities500.txt"
  for (const line of readFileSync(path, "utf8").trimEnd().split("\n")) {
    const [, label, ascii, , y, x] = line.split("\t", 6)
    for (const value of new Set([plain(label), plain(ascii)])) {
      if (!value) continue
      if (!names.has(value)) names.set(value, [])
      names.get(value).push([Number(x), Number(y)])
    }
  }
  return { names, source: fileHash(path) }
}

function quality(point, centers) {
  // Within one source prefer mapped nodes, then complete postcodes.
  // Distance to a matching town breaks ties between distant homonyms.
  const tier = (point.cc ? 4 : 0) + (point.node ? 0 : 2) + (point.postcode ? 0 : 1)
  let nearest = 8191
  if (centers) {
    const cosine = Math.cos((point.lat * Math.PI) / 180)
    for (const [lon, lat] of centers) {
      const dx = Math.abs(lon - point.lon)
      nearest = Math.min(nearest, Math.round(20000 * Math.hypot(Math.min(dx, 360 - dx) * cosine, lat - point.lat)))
    }
  }
  return tier * 8192 + nearest
}

function stream(path) {
  const fd = openSync(path, "w"),
    bytes = Buffer.allocUnsafe(256 * 1024)
  let size = 0
  function flush() {
    let n = 0
    while (n < size) n += writeSync(fd, bytes, n, size - n)
    size = 0
  }
  function put(count) {
    if (size + count > bytes.length) flush()
    size += count
    return size - count
  }
  return {
    bytes,
    put,
    finish() {
      flush()
      closeSync(fd)
    },
  }
}

function bodies(bytes, visit) {
  const seen = new Set()
  function scan(offset, length) {
    for (let i = 0; i < length; i++) {
      const ref = offset + i * entry
      const pos = bytes.readUInt32LE(ref),
        size = bytes.readUInt16LE(ref + 4)
      if (!pos || seen.has(pos)) continue
      seen.add(pos)
      if (!size) scan(pos, 16)
      else visit(pos, bytes.subarray(pos, pos + size))
    }
  }
  scan(0, width)
}

const [folder = join(root, "blocks"), out = join(root, "name-parts"), input = "all"] = process.argv.slice(2)
const bands = input === "all" ? Array.from({ length: height }, (_, i) => i) : input.split(",").map(Number)
const { names, source } = localities()
mkdirSync(out, { recursive: true })
const files = Array.from({ length: 64 }, (_, index) => stream(join(out, index + ".rows")))
const locations = stream(join(out, "blocks.idx"))
const counts = { owned: 0, missingCity: 0, missingStreet: 0, missingNumber: 0, osm: 0, register: 0, blocks: 0 }
const digests = []
function index(band, offset, data) {
  const block = openBlock(data)
  const row = locations.put(8)
  locations.bytes.writeUInt16LE(band, row)
  locations.bytes.writeUInt16LE(data.length, row + 2)
  locations.bytes.writeUInt32LE(offset, row + 4)
  const cities = new Map(),
    numbers = new Map()
  for (let i = 0; i < block.count; i++) {
    const p = block.get(i)
    if (!block.covers(p.lon, p.lat)) continue
    counts.owned++
    if (!cities.has(p.city)) {
      const city = plain(p.city)
      cities.set(p.city, { city, centers: names.get(city), streets: new Map() })
    }
    const { city, centers, streets } = cities.get(p.city)
    if (!city) {
      counts.missingCity++
      continue
    }
    const name = p.street || p.place
    if (!streets.has(name)) {
      const street = plain(name)
      streets.set(name, street ? streetId(city, street) : null)
    }
    const key = streets.get(name)
    if (!key) {
      counts.missingStreet++
      continue
    }
    if (!numbers.has(p.number)) {
      const value = numberKey("", p.number)
      numbers.set(p.number, value ? houseId(value) : null)
    }
    const number = numbers.get(p.number)
    if (number === null) {
      counts.missingNumber++
      continue
    }
    const [bucket, tag] = key
    const f = files[bucket >>> 16]
    const k = f.put(16)
    f.bytes.writeUInt16LE(bucket & 65535, k)
    f.bytes.writeUInt16LE(quality(p, centers), k + 2)
    f.bytes.writeUInt32LE(tag, k + 4)
    f.bytes.writeUInt32LE(number, k + 8)
    f.bytes.writeUInt32LE(counts.blocks, k + 12)
    if (p.cc) counts.register++
    else counts.osm++
  }
  counts.blocks++
}
try {
  for (const band of bands) {
    const path = join(folder, bandFile(band))
    const bytes = readFileSync(path),
      sha = hash(bytes)
    const meta = json(path + ".json")
    if (meta.band !== band || sha !== meta.sha256) throw Error("Invalid latitude strip")
    digests.push(sha)
    const start = counts.owned
    bodies(bytes, (offset, data) => index(band, offset, data))
    if (counts.owned - start !== meta.owned) throw Error("Wrong home count")
    if ((band + 1) % 10 === 0) console.log(band, counts.owned, counts.osm, counts.register)
  }
} finally {
  locations.finish()
  files.forEach((file) => file.finish())
}
const report = { counts, source, blocksSHA256: hash(digests.join("")), bands: bands.length }
save(join(out, "parts.json"), report)
console.log(report)
