import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, brotliDecompressSync, constants, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { httpBucket } from "./http.mjs"

// The offline archive stores columns followed by display names and search keys.
// A negative reference encodes an alias for the same place as its primary name.
const raw = zstdDecompressSync(readFileSync("datasets/v1/houses/towns/towns.zst"))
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
const word = i => names[count + i]

const blocks = []
let offset = 0
function pages(entries) {
  const boundaries = []
  for (let start = 0; start < entries.length; start += 160) {
    boundaries.push([entries[start][0], offset])
    const rows = entries.slice(start, start + 160).map(([, i]) => {
      const ref = refs[i]
      const id = ref < 0 ? ~ref : ref
      return [i, word(i), ref, names[id], lat[id], lon[id], population[id], region[id], rank[id]]
    })
    const bytes = zstdCompressSync(Buffer.from(JSON.stringify(rows)), {
      params: { [constants.ZSTD_c_compressionLevel]: 9 },
    })
    blocks.push(bytes)
    offset += bytes.length
  }
  boundaries.push(["", offset])
  return boundaries
}

const all = pages(Array.from(refs.keys(), i => [word(i), i]))
const left = [], right = []
for (let i = 0; i < keys; i++) {
  const key = word(i)
  const n = key.length
  if (refs[i] < 0 || n < 4) continue
  // Match the reader's half-length keys for queries one edit away.
  // A transposition across the midpoint changes both halves.
  for (let k = 2; k <= 5; k++) {
    if (n < 2 * k - 1 || (k < 5 && n > 2 * k + 2)) continue
    left.push([k + key.slice(0, k), i])
    right.push([k + key.slice(-k), i])
    if (n === 2 * k && key[k] !== key[k - 1]) left.push([k + key.slice(0, k - 1) + key[k], i])
  }
}
const byKey = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0
const towns = Buffer.from(JSON.stringify({ header, all, left: pages(left.sort(byKey)), right: pages(right.sort(byKey)) }))

// Append the page boundaries to the existing street and GPS directory.
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
const digest = "c5b80746ca400a4f846d934f6ad06d1ed22563254b2cb424d3b38a1a69111ec7"
const source = await httpBucket().get("v2/houses/start-" + digest.slice(0, 16) + ".br")
const compressed = Buffer.from(await source.arrayBuffer())
if (hash(compressed) !== digest) throw Error("Incorrect v2 directory")
const base = brotliDecompressSync(compressed)
const end = base.indexOf(10)
const spans = JSON.parse(base.toString("utf8", 0, end))
spans.push(["towns", towns.length])
const directory = Buffer.concat([Buffer.from(JSON.stringify(spans) + "\n"), base.subarray(end + 1), towns])
const startup = brotliCompressSync(directory, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })

mkdirSync("datasets/v3/build", { recursive: true })
for (const [prefix, bytes, extension] of [["lookup", Buffer.concat(blocks), "bin"], ["start", startup, "br"]]) {
  const path = `datasets/v3/build/${prefix}-${hash(bytes).slice(0, 16)}.${extension}`
  writeFileSync(path, bytes)
  console.log(hash(bytes), path)
}
