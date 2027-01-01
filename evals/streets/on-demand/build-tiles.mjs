import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { openAtlas, plain } from "../../../datasets/v4/reader/street.mjs"
import { directory } from "./directory.mjs"
import { httpBucket } from "./http.mjs"
import { bucket } from "./tiles.mjs"

const dir = "datasets/v1/houses/photon-261220-e7-atlas"
const output = "datasets/v4/build"
mkdirSync(output, { recursive: true })
const json = value => Buffer.from(JSON.stringify(value))
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
const read = name => readFileSync(dir + "/" + name)
function write(name, bytes, extension = "bin") {
  const digest = hash(bytes)
  const path = output + "/" + name + "-" + digest.slice(0, 16) + "." + extension
  writeFileSync(path, bytes)
  console.log(digest, path)
}

// Keep page IDs in the original order so the street postings still apply.
const { points, numbers } = openAtlas(dir)
function dictionary(name) {
  const index = read(name + ".idx")
  const data = read(name + ".bin")
  const names = []
  for (let i = 8; i < index.length - 16; i += 16) {
    const page = data.subarray(index.readUInt32LE(i), index.readUInt32LE(i + 16))
    names.push(...JSON.parse(zstdDecompressSync(page)))
  }
  return names
}

const dictionaries = ["street", "number", "city", "postcode"].map(dictionary)
const index = read("points.idx")
const data = read("points.bin")
const position = i => index.readUInt32LE(16 * i + 8)
function tile(start) {
  const end = Math.min(start + 8, points.length)
  const sets = dictionaries.map(() => new Set())
  const body = data.subarray(position(start), position(end))
  const header = Buffer.alloc(8 + 8 * (end - start))
  header.writeUInt32LE(end - start)
  header.writeUInt32LE(body.length, 4)
  for (let i = start; i < end; i++) {
    const columns = points.get(i)
    sets.forEach((set, j) => {
      for (const id of columns[j + 2]) set.add(id)
    })
    header.writeUInt32LE(index.readUIntLE(16 * i, 6), 8 + 8 * (i - start))
    header.writeUInt32LE(position(i) - position(start), 12 + 8 * (i - start))
  }
  const names = sets.map((set, j) => {
    const ids = Array.from(set).sort((a, b) => a - b)
    return [ids.map((id, i) => id - (ids[i - 1] ?? 0)), ids.map(id => dictionaries[j][id])]
  })
  return Buffer.concat([header, body, zstdCompressSync(json(names))])
}

function packColumns(rows, widths) {
  const bytes = Buffer.alloc(rows.length * widths.reduce((a, b) => a + b))
  rows.forEach((row, i) => {
    let at = i
    widths.forEach((width, j) => {
      let delta = (row[j] - (i ? rows[i - 1][j] : 0)) >>> 0
      for (let k = 0; k < width; k++) {
        bytes[at] = delta & 255
        delta >>>= 8
        at += rows.length
      }
      if (delta) throw Error("Directory column overflow")
    })
  })
  return bytes
}

function buildTiles() {
  const bounds = [], chunks = []
  let offset = 0
  for (let i = 0; i < points.length; i += 8) {
    if (i / 8 === 12288 || i / 8 === 22528) {
      write("tiles", Buffer.concat(chunks))
      chunks.length = 0
    }
    bounds.push([index.readUIntLE(16 * i, 6), offset])
    const block = tile(i)
    chunks.push(block)
    offset += block.length
  }
  write("tiles", Buffer.concat(chunks))
  bounds.push([0, offset])
  return packColumns(bounds, [4, 3])
}

// Reuse the verified street boundaries, city extents and town offsets.
const v3 = "c2dbfb8633c63691173ce339cd106ea07204d59d52eb94be40d490b47ef5391c"
const response = await httpBucket().get("v3/houses/start-" + v3.slice(0, 16) + ".br")
const source = Buffer.from(await response.arrayBuffer())
if (hash(source) !== v3) throw Error("Incorrect v3 directory")
const { spans, labels } = directory(source)
function pack(extra, offsets = []) {
  const sections = [...offsets.map(start => [start, spans.find(s => s.start === start).data]), ...Object.entries(extra)]
  const header = sections.map(([key, bytes]) => [key, bytes.length])
  const raw = Buffer.concat([json(header), Buffer.from("\n"), ...sections.map(([, bytes]) => bytes)])
  return brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })
}

const tiles = buildTiles()
const world = 1160473600
write("gps", pack({ tiles }, [world]), "br")
write("town", pack({ towns: labels.towns }), "br")

const cities = dictionaries[2]
const buckets = Array.from({ length: 512 }, () => [])
for (let id = 1; id < cities.length; id++) {
  const name = cities[id], key = plain(name)
  if (key) buckets[bucket(key)].push([key, id, name, labels.extents[id], labels.extents[id + cities.length]])
}
const offsets = [0]
const chunks = buckets.map(rows => {
  const bytes = zstdCompressSync(json(rows))
  offsets.push(offsets.at(-1) + bytes.length)
  return bytes
})
const blocks = JSON.parse(labels.blocks)
const streets = packColumns(blocks.map(([, id, offset]) => [id, offset]), [2, 4])
const names = json(blocks.map(([name]) => name))
const numeric = Array.from({ length: 10000 }, (_, i) => numbers.range(String(i)))
const ranges = packColumns(numeric, [4, 4])
const root = pack({ names, streets, tiles, ranges, cityOffsets: json(offsets), patterns: json([...labels.patterns]) },
  [world, 5845504, 5879296])
console.log(hash(root), "address directory", root.length)

// A single cold range request gets both the directory and the input city's shard.
const groups = Array.from({ length: 128 }, (_, i) => Buffer.concat([root, ...chunks.slice(i * 4, i * 4 + 4)]))
const stride = Math.max(...groups.map(group => group.length))
const lookup = Buffer.alloc(stride * groups.length)
groups.forEach((group, i) => group.copy(lookup, i * stride))
console.log("Stride", stride)
write("lookup", lookup)
