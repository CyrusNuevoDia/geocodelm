import { makePrint } from "./sight-key.js"
export function openSights(bytes) {
  const decoder = new TextDecoder()
  let p = bytes.indexOf(10) + 1
  const [countries, count, n, len] = JSON.parse(decoder.decode(bytes.subarray(0, p - 1)))
  const print = makePrint(JSON.parse(decoder.decode(bytes.subarray(p, (p += len)))))
  const coords = new DataView(bytes.buffer, bytes.byteOffset + p, count * 7)
  function delta(i) {
    const z = coords.getUint8(i) | (coords.getUint8(2 * count + i) << 8)
    return (z >>> 1) ^ -(z & 1)
  }
  // Checkpoint the two signed delta streams every 32 sights.
  const ys = new Uint16Array(Math.ceil(count / 32)),
    xs = new Uint16Array(ys.length)
  for (let i = 0, a = 0, b = 0; i < count; i++) {
    a += delta(i)
    b += delta(count + i)
    if (!(i & 31)) {
      ys[i >> 5] = a
      xs[i >> 5] = b
    }
  }
  p += count * 7
  const offsets = new Uint32Array(16385)
  const buckets = p
  for (let i = 0, b = 0, h = 0; h < 1048576; b++) {
    if (bytes[p + (b >> 3)] & (1 << (b & 7))) i++
    else if (!(++h & 63)) offsets[h >> 6] = i
  }
  p += Math.ceil((n + 1048576) / 8)
  const low = new DataView(bytes.buffer, bytes.byteOffset + p, bytes.length - p)
  return (name) => {
    const k = print(name),
      h = k >>> 8
    // The bucket bitmap is unary. Sample one starting position per 64
    // buckets and scan only the tail of that block.
    let j = offsets[h >> 6],
      bit = j + (h & ~63)
    for (let skip = h & 63; skip; bit++) {
      if (bytes[buckets + (bit >> 3)] & (1 << (bit & 7))) j++
      else skip--
    }
    for (; bytes[buckets + (bit >> 3)] & (1 << (bit & 7)); bit++, j++) {
      const pos = j * 26,
        off = pos >> 3,
        shift = pos & 7,
        v = low.getUint32(off, true) >>> shift
      if ((v & 255) !== (k & 255)) continue
      const id = (v >>> 8) & 262143
      let y = ys[id >> 5],
        x = xs[id >> 5]
      for (let i = (id & ~31) + 1; i <= id; i++) {
        y += delta(i)
        x += delta(count + i)
      }
      return {
        lat: (y & 65535) / 125 - 90,
        lng: (x & 65535) / 125 - 180,
        country: countries[coords.getUint8(count * 4 + id)],
        views: coords.getUint8(count * 5 + id) / 8 + 0.4375,
        kind: coords.getUint8(count * 6 + id),
      }
    }
  }
}
