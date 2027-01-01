import { brotliDecompressSync } from "node:zlib"

// The directory stores consecutive differences in separate byte columns.
// Recreate the point and posting indexes in the offline reader's format.
function unpackIndex(data) {
  const rows = data.length / 10
  const out = Buffer.alloc(rows * 16)
  let key = 0, offset = 0
  for (let i = 0; i < rows; i++) {
    let delta = 0
    for (let j = 5; j >= 0; j--) delta = delta * 256 + data[i + j * rows]
    key = (key + delta) % 2 ** 48
    offset = (offset + data[i + 6 * rows] + (data[i + 7 * rows] << 8) +
      (data[i + 8 * rows] << 16) + (data[i + 9 * rows] << 24)) >>> 0
    out.writeUIntLE(key, i * 16, 6)
    out.writeUInt32LE(offset, i * 16 + 8)
  }
  return out
}

// Adjacent city names and postcodes share a prefix. Decode once into a
// contiguous buffer so a lookup only allocates the strings it returns.
function dictionary(data) {
  const count = data.readUInt32LE(0)
  const flat = Buffer.alloc(data.readUInt32LE(4))
  const offsets = new Uint32Array(count + 1)
  let size = 0, cursor = 8 + count * 2
  for (let i = 0; i < count; i++) {
    const prefix = (i ? size - offsets[i - 1] : 0) - data[8 + i]
    const tail = data[8 + count + i]
    if (prefix) flat.copy(flat, size, offsets[i - 1], offsets[i - 1] + prefix)
    data.copy(flat, size + prefix, cursor, cursor + tail)
    cursor += tail
    size += prefix + tail
    offsets[i + 1] = size
  }
  return { value: i => flat.toString("utf8", offsets[i], offsets[i + 1]), close() {} }
}

export function directory(bytes) {
  const raw = brotliDecompressSync(bytes)
  const end = raw.indexOf(10)
  const spans = [], labels = {}
  let cursor = end + 1
  for (const [start, length, encoding] of JSON.parse(raw.toString("utf8", 0, end))) {
    const data = raw.subarray(cursor, cursor + length)
    cursor += length
    if (start === "patterns") labels.patterns = new Set(JSON.parse(data))
    else if (typeof start === "string") labels[start] = data
    else if (typeof encoding === "string") labels[encoding.slice(0, -4)] = dictionary(data)
    else spans.push({ start, data: encoding ? unpackIndex(data) : data })
  }
  return { labels, spans }
}
