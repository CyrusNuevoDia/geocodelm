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

// Consecutive differences are stored one byte column at a time.
export function columns(data, widths) {
  const rows = data.length / widths.reduce((a, b) => a + b)
  let start = 0
  return widths.map(width => {
    const values = new Uint32Array(rows)
    for (let i = 0; i < rows; i++) {
      let delta = 0
      for (let j = width - 1; j >= 0; j--) delta = delta * 256 + data[start + j * rows + i]
      values[i] = (i ? values[i - 1] : 0) + delta
    }
    start += width * rows
    return values
  })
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
    else if (typeof encoding !== "string") spans.push({ start, data: encoding ? unpackIndex(data) : data })
  }
  return { labels, spans }
}
