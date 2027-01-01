// Re-encode the audited reference, checking every value including padding.
// --verify reads both indexes from disk instead of creating any files.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import {
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join, resolve } from "node:path"
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { pack, unpack, packRefs, unpackRefs, routeStarts } from "./columns.mjs"
import { readBytes, unpack as unpackDeltas, unpackPostings } from "./world.mjs"

const offsetAt = (index, i) => Number(index.readBigUInt64LE(16 * i + 8))
function page(fd, index, i) {
  const start = offsetAt(index, i)
  return readBytes(fd, start, offsetAt(index, i + 1) - start)
}

// Each street's table records the point pages containing its addresses.
// Prefix sums give each (street, table slot) a unique integer, so a
// posting needs only a house number and one global route ordinal.
function routeCounts(dir, { page: size, counts }) {
  const index = readFileSync(join(dir, "routes.idx"))
  const fd = openSync(join(dir, "routes.bin"), "r")
  const lengths = Buffer.alloc(4 * counts.street)
  try {
    for (let j = 0; j < counts.street; j += size) {
      const raw = zstdDecompressSync(page(fd, index, j / size))
      const [words] = unpackDeltas(raw, raw.length / 4, 1)
      const n = Math.min(size, counts.street - j)
      assert.equal(words[0], n)
      for (let i = 0; i < n; i++) {
        const length = (i + 1 < n ? words[i + 1] : words.length) - words[i]
        // Slot zero is reserved for padding in the last posting page.
        assert(j + i === 0 ? length === 0 : length > 0)
        lengths.writeUInt32LE(length || 1, (j + i) * 4)
      }
    }
  } finally {
    closeSync(fd)
  }
  return lengths
}

function convert(from, to, meta, file, verify) {
  const points = file === "points"
  const cell = meta.step / meta.quantum
  const rawIndex = readFileSync(join(from, file + ".idx"))
  const path = join(to, file + ".bin")
  const directory = join(to, file + ".idx")
  const index = verify ? readFileSync(directory) : Buffer.from(rawIndex)
  const input = openSync(join(from, file + ".bin"), "r")
  const output = openSync(path, verify ? "r" : "w")
  const original = createHash("sha256"),
    packed = createHash("sha256")
  let offset = 0
  function append(bytes) {
    if (!verify) writeFileSync(output, bytes)
    packed.update(bytes)
    offset += bytes.length
  }
  try {
    const n = Math.ceil(meta.counts[file] / meta.page)
    assert.equal(index.length, 16 * (n + 1))
    let starts
    if (!points) {
      const sizes = routeCounts(from, meta)
      const header = verify
        ? readBytes(output, 0, offsetAt(index, 0))
        : zstdCompressSync(sizes, {
            params: {
              [constants.ZSTD_c_compressionLevel]: 12,
              [constants.ZSTD_c_checksumFlag]: 1,
            },
          })
      assert(zstdDecompressSync(header).equals(sizes))
      starts = routeStarts(sizes)
      append(header)
    }
    for (let i = 0; i <= n; i++) {
      if (verify) {
        assert.equal(index.readBigUInt64LE(i * 16), rawIndex.readBigUInt64LE(i * 16))
        assert.equal(offsetAt(index, i), offset)
      } else index.writeBigUInt64LE(BigInt(offset), i * 16 + 8)
      if (i === n) break
      const raw = page(input, rawIndex, i)
      original.update(raw)
      const data = zstdDecompressSync(raw)
      if (points) {
        const columns = unpackDeltas(data, meta.page, 7)
        const bytes = verify ? page(output, index, i) : pack(columns, cell)
        const decoded = unpack(bytes, cell)
        for (let j = 0; j < columns.length; j++) {
          if (!Buffer.from(columns[j].buffer).equals(Buffer.from(decoded[j].buffer)))
            throw Error("Point mismatch at page " + i + ", column " + j)
        }
        append(bytes)
      } else {
        const columns = unpackPostings(data, meta.page)
        const bytes = verify ? page(output, index, i) : packRefs(columns, starts)
        const [numbers, ordinals] = unpackRefs(bytes, starts)
        const [h, s, local] = columns
        for (let j = 0; j < meta.page; j++) {
          if (numbers[j] !== h[j] || ordinals[j] !== starts[s[j]] + local[j] || ordinals[j] >= starts[s[j] + 1])
            throw Error("Posting mismatch at page " + i + ", row " + j)
        }
        append(bytes)
      }
      if (i && i % 50000 === 0) console.log(from, file, i, "/", n)
    }
    assert.equal(statSync(path).size, offset)
    if (!verify) writeFileSync(directory, index)
  } finally {
    closeSync(input)
    closeSync(output)
  }
  console.log(to, file, meta.counts[file], offset)
  return { original: original.digest("hex"), packed: packed.digest("hex") }
}

function compact(from, to, verify) {
  const files = readdirSync(from)
  const catalog = files.includes("catalog.json")
  if (!verify) mkdirSync(to, { recursive: true })
  for (const f of files) {
    const src = join(from, f),
      dest = join(to, f)
    if (catalog && f !== "catalog.json") compact(src, dest, verify)
    else if (!["points.bin", "points.idx", "postings.bin", "postings.idx", "world.json"].includes(f)) {
      if (verify) assert(readFileSync(src).equals(readFileSync(dest)), src)
      else copyFileSync(src, dest)
    }
  }
  if (catalog) return
  const meta = JSON.parse(readFileSync(join(from, "world.json")))
  assert(meta.version === 3 && !meta.encoding && meta.page === 1024 && [10, 125].includes(meta.quantum))
  const columns = {}
  for (const file of ["postings", "points"]) columns[file] = convert(from, to, meta, file, verify)
  const receipt = { ...meta, encoding: "rice", sha256: columns }
  const manifest = join(to, "world.json")
  if (verify) assert.deepEqual(JSON.parse(readFileSync(manifest)), receipt)
  else writeFileSync(manifest, JSON.stringify(receipt))
}

const [, , from, to, mode] = process.argv
if (!from || !to || resolve(from) === resolve(to) || (mode && mode !== "--verify"))
  throw Error("Expected input-index output-index [--verify]")
compact(from, to, mode === "--verify")
