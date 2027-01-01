import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { openAtlas } from "../../../datasets/v5/reader/street.mjs"

const dir = "datasets/v1/houses/photon-261220-e7-atlas"
const output = "datasets/v5/build"
mkdirSync(output, { recursive: true })
const json = value => Buffer.from(JSON.stringify(value))
const read = name => readFileSync(dir + "/" + name)
const group = 2

// Keep page IDs in the original order so the street postings still apply.
const { points } = openAtlas(dir)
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
  const end = Math.min(start + group, points.length)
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

// Split at tile boundaries so each range fits in one edge-cached object.
const bounds = []
let offset = 0
const starts = [0, 40960, 71680, 102400]
for (const [part, first] of starts.entries()) {
  const end = Math.min(points.length, (starts[part + 1] ?? Infinity) * group)
  const chunks = []
  for (let i = first * group; i < end; i += group) {
    bounds.push([index.readUIntLE(16 * i, 6), offset])
    const block = tile(i)
    chunks.push(block)
    offset += block.length
  }
  const bytes = Buffer.concat(chunks)
  if (bytes.length >= 400_000_000) throw Error("Tile file exceeds 400 MB")
  const digest = createHash("sha256").update(bytes).digest("hex")
  const path = output + "/tiles-" + digest.slice(0, 16) + ".bin"
  writeFileSync(path, bytes)
  console.log(first, digest, bytes.length, path)
}
bounds.push([0, offset])
writeFileSync(output + "/bounds.json", json(bounds))
