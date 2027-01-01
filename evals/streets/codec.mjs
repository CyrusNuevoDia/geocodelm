// Files are local experiment outputs. CRC protects against accidental corruption.
import { brotliCompressSync, brotliDecompressSync, constants, crc32 } from "node:zlib"
import { Coder, encodePositions, decodePositions } from "./positions.mjs"

function labels({ starts, numbers, suffix, postal, source }, bytes) {
  const coder = new Coder(bytes)
  let prevZip = 0,
    prevSource = 1,
    maxZip = 0
  const recent = [0]
  for (let j = 0; j + 1 < starts.length; j++) {
    const start = starts[j],
      end = starts[j + 1]
    const half = Math.ceil((end - start) / 2)
    let odd = start
    if (!bytes) while (odd < end && !(numbers[odd] & 1)) odd++
    const mid = start + half + coder.int(Math.min(6, 32 - Math.clz32(end - start)), odd - start - half)
    if (mid < start || mid > end) throw Error("Invalid numbering counts")
    // Encode both sides in ascending order to predict regular runs of house numbers.
    for (let side = 0; side < 2; side++) {
      const begin = side ? mid : start,
        stop = side ? end : mid
      let n = -side,
        prev = 1,
        tail = 0
      for (let k = 0; k < stop - begin; k++) {
        const i = side ? stop - 1 - k : begin + k
        const cls =
          k === 0
            ? stop - begin === 1
              ? 0
              : 1
            : prev === 1
              ? 2
              : prev === 0
                ? 3
                : prev <= 5
                  ? 4
                  : prev <= 25
                    ? 5
                    : 6
        let kind = cls + (n >= 100 ? 7 : 0)
        if (side && k === 0 && mid > start) {
          const first = numbers[start]
          kind = 14 + (first === 2 ? 1 : first === 0 ? 2 : first > 100 ? 3 : 0)
        }
        // Streets often start the odd and even sides in the same block.
        const predicted = kind >= 14 && numbers[start] > 2 ? numbers[start] / 2 : 1
        const delta = predicted + coder.int(16 + kind, (numbers[i] - n) / 2 - predicted)
        const context = ((delta === 0 ? 0 : delta === 1 ? 1 : 2) * 2 + Number(!!tail)) * 2 + Number(k === 0)
        // Ties are ordered by suffix id, in reverse on the odd side here.
        const serial = tail && delta === 0
        const predictedTail = serial ? tail + (side ? -1 : 1) : 1
        tail = coder.code(7000 + context, Number(!!suffix[i]))
          ? predictedTail + coder.int(serial ? 52 + side : 50 + Number(!!tail), suffix[i] - predictedTail)
          : 0
        n += delta * 2
        prev = delta
        const group = i === start ? 0 : delta === 0 ? 1 : delta === 1 ? 2 : 3
        // A street can alternate between a few distant dictionary entries.
        const old = prevZip
        if (coder.code(7100 + group * 2 + Number(!old), Number(postal[i] !== old))) {
          const hit = bytes ? -1 : recent.indexOf(postal[i])
          if (coder.code(7120 + group, Number(postal[i] === maxZip + 1))) prevZip = maxZip + 1
          else if (coder.code(7130 + group, Number(!postal[i]))) prevZip = 0
          else if (coder.code(7140 + group, Number(hit > 0))) prevZip = recent[coder.int(54 + group, hit - 1) + 1]
          else prevZip += coder.int(76 + group, postal[i] - old)
          const index = recent.indexOf(prevZip)
          if (index >= 0) recent.splice(index, 1)
          recent.unshift(prevZip)
          if (recent.length > 16) recent.pop()
          maxZip = Math.max(maxZip, prevZip)
        }
        const family = !prevZip ? 0 : prevZip === old ? 1 : 2
        prevSource += coder.int(60 + group * 3 + prevSource - 1 + 20 * family, source[i] - prevSource)
        if (bytes) {
          numbers[i] = n
          suffix[i] = tail
          postal[i] = prevZip
          source[i] = prevSource
        }
      }
    }
  }
  if (!bytes) return coder.done()
}

export function encodeLabels(table, quality = 11) {
  const { city, names, suffixes, postcodes, starts } = table
  const lengths = names.map((_, j) => starts[j + 1] - starts[j])
  const text = JSON.stringify([city, names, suffixes, postcodes, lengths])
  const metadata = brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } })
  const header = Buffer.alloc(4)
  header.writeUInt32LE(metadata.length)
  return Buffer.concat([header, metadata, labels(table)])
}

function decodeLabels(bytes) {
  const end = 4 + bytes.readUInt32LE()
  const [city, names, suffixes, postcodes, lengths] = JSON.parse(brotliDecompressSync(bytes.subarray(4, end)))
  const starts = [0]
  for (const n of lengths) starts.push(starts.at(-1) + n)
  const count = starts.at(-1)
  const table = {
    city,
    names,
    postcodes,
    suffixes,
    starts,
    numbers: new Int32Array(count),
    suffix: new Uint32Array(count),
    postal: new Uint32Array(count),
    source: new Uint8Array(count),
  }
  labels(table, bytes.subarray(end))
  return table
}

export function encode(table, radius, quality = 11, metadata = encodeLabels(table, quality)) {
  const geometry = encodePositions(table, radius)
  const header = Buffer.alloc(12)
  header.write("GCA2")
  header.writeUInt32LE(metadata.length, 4)
  const file = Buffer.concat([header, metadata, geometry])
  file.writeUInt32LE(crc32(file.subarray(12)), 8)
  return file
}

export function decode(buffer) {
  if (buffer.toString("ascii", 0, 4) !== "GCA2" || buffer.readUInt32LE(8) !== crc32(buffer.subarray(12)))
    throw Error("Corrupt city file")
  const end = 12 + buffer.readUInt32LE(4)
  const table = decodeLabels(buffer.subarray(12, end))
  return Object.assign(table, decodePositions(buffer.subarray(end), table))
}
