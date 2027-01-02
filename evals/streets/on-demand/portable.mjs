import { decompress } from "fzstd"

// Keep the JS dictionary lazy on runtimes that already ship the codecs.
const zlib = globalThis.process?.getBuiltinModule?.("node:zlib")

export const join = (...parts) => parts.join("/")
export const basename = path => path.split("/").at(-1)
export const isMarkedAsUntransferable = () => true
export const brotliDecompressSync = bytes =>
  zlib?.brotliDecompressSync ? zlib.brotliDecompressSync(bytes) : Buffer.from(require("brotli/decompress").decompress(bytes))

export function crc32(bytes) {
  if (zlib?.crc32) return zlib.crc32(bytes)
  let crc = -1
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return ~crc >>> 0
}

// GPS leaves pad the last Zstandard frame to a 2 KiB boundary.
// fzstd interprets trailing zeros as a second frame, so stop at the last block.
export function zstdDecompressSync(input, { maxOutputLength = 64 << 20 } = {}) {
  const bytes = new Uint8Array(input.buffer ?? input, input.byteOffset, input.byteLength)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const flags = bytes[4], single = flags >> 5 & 1, size = flags >> 6
  let end = 6 - single + [0, 1, 2, 4][flags & 3] + (size ? 1 << size : single)
  let header
  do {
    header = view.getUint16(end, true) + (view.getUint8(end + 2) << 16)
    end += 3 + ((header & 6) === 2 ? 1 : header >>> 3)
  } while (!(header & 1))
  if (flags & 4) end += 4
  if (end > bytes.length) throw Error("Truncated map frame")
  if (zlib?.zstdDecompressSync) return zlib.zstdDecompressSync(bytes.subarray(0, end), { maxOutputLength })
  const result = decompress(bytes.subarray(0, end))
  if (result.length > maxOutputLength) throw Error("Oversized map frame")
  return Buffer.from(result.buffer, result.byteOffset, result.byteLength)
}
