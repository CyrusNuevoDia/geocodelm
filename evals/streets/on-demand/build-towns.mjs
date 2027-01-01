import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, constants, zstdCompressSync, zstdDecompressSync } from "node:zlib"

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
const byKey = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0

// Store just enough of each boundary to separate it from the previous
// page. Equal keys can span pages and must retain their complete boundary.
function pages(entries, size) {
  const boundaries = []
  for (let start = 0; start < entries.length; start += size) {
    const first = entries[start][0]
    const previous = entries[start - 1]?.[0] ?? ""
    let n = 0
    while (n < first.length && previous[n] === first[n]) n++
    const rows = entries.slice(start, start + size).map(([, i]) => {
      const ref = refs[i]
      const id = ref < 0 ? ~ref : ref
      return [i, word(i), ref, names[id], lat[id], lon[id], population[id], region[id], rank[id]]
    })
    const bytes = zstdCompressSync(Buffer.from(JSON.stringify(rows)), {
      params: { [constants.ZSTD_c_compressionLevel]: 9 },
    })
    // Round ranges to 256-byte units so the directory only needs small
    // numbers. The exact frame length travels with its compressed data.
    const units = Math.ceil((bytes.length + 2) / 256)
    const block = Buffer.alloc(units * 256)
    block.writeUInt16LE(bytes.length)
    bytes.copy(block, 2)
    blocks.push(block)
    boundaries.push([first.slice(0, n + 1), units])
  }
  return [boundaries.map(([key]) => key).join("\n"), boundaries.map(([, length]) => length)]
}

const all = pages(Array.from(refs.keys(), i => [word(i), i]), 400)
const left = [], right = [], local = [], endings = []
for (let i = 0; i < keys; i++) {
  const key = word(i)
  const n = key.length
  const id = refs[i] < 0 ? ~refs[i] : refs[i]
  const cc = header.regions[region[id]].cc
  local.push([cc + key, i])
  if (refs[i] < 0 || n < 4) continue
  // For four- and five-letter queries, the two-letter prefix meets the
  // suffix. Index a swap across that seam on one side as well.
  const swapped = key[1] !== key[2]
  if (n <= 5) endings.push([cc + 2 + key.slice(-2), i])
  endings.push([cc + 3 + key.slice(-3), i])
  if (n === 5 && swapped) endings.push([cc + 3 + key[1] + key.slice(-2), i])
  if (n === 4 && swapped) local.push([cc + key[0] + key[2], i])

  // Worldwide, use longer keys to bound common prefixes and suffixes.
  // Include all target lengths within one edit of either query length
  // that uses a k-letter prefix (2k and 2k + 1), capped at k = 5.
  for (let k = 2; k <= 5; k++) {
    if (n < 2 * k - 1 || (k < 5 && n > 2 * k + 2)) continue
    left.push([k + key.slice(0, k), i])
    if (k > 2 || n <= 5) right.push([k + key.slice(-k), i])
    if (k === 2 && n === 4) right.push([3 + key.slice(-3), i])
    if (k === 2 && n === 5 && swapped) right.push([3 + key[1] + key.slice(-2), i])
    if (n === 2 * k && key[k] !== key[k - 1]) left.push([k + key.slice(0, k - 1) + key[k], i])
  }
}
const tables = {
  all,
  left: pages(left.sort(byKey), 224),
  right: pages(right.sort(byKey), 224),
  local: pages(local.sort(byKey), 400),
  endings: pages(endings.sort(byKey), 400),
}

const output = process.argv[2] ?? "datasets/v5/build"
mkdirSync(output, { recursive: true })
function write(prefix, bytes, extension) {
  const digest = createHash("sha256").update(bytes).digest("hex")
  const file = prefix + "-" + digest.slice(0, 16) + "." + extension
  writeFileSync(output + "/" + file, bytes)
  console.log(digest, file, bytes.length)
  return file
}
const file = write("lookup", Buffer.concat(blocks), "bin")
const towns = Buffer.from(JSON.stringify({ header, tables, file }))
const directory = Buffer.concat([Buffer.from(JSON.stringify([["towns", towns.length]]) + "\n"), towns])
write("town", brotliCompressSync(directory, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }), "br")
