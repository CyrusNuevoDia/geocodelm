import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { zstdCompressSync } from "node:zlib"
import { atlas, dictionary } from "./atlas.mjs"
import { hash, words } from "./keys.mjs"

const output = "datasets/v6/build"
mkdirSync(output, { recursive: true })
const { points } = atlas()
const cities = dictionary("city")
const streets = dictionary("street")
const numbers = dictionary("number")
const codes = dictionary("postcode")
const seed = Uint32Array.from(cities, value => hash(value, 377))
const streetKeys = Uint32Array.from(streets, words)
const numberKeys = Uint32Array.from(numbers, words)

const buckets = 131072
const head = new Uint32Array(buckets)
const next = new Uint32Array(points.count + 1)
const [xs, ys, street, number, city, postcode] = Array.from({ length: 6 }, () => new Int32Array(points.count + 1))
const flags = new Uint8Array(points.count + 1)
let count = 0
for (let page = 0; page < points.length; page++) {
  const [x, y, s, n, c, p, f] = points.get(page)
  const length = Math.min(1024, points.count - page * 1024)
  for (let i = 0; i < length; i++) {
    if (!s[i] || !c[i]) continue
    const key = seed[c[i]] ^ (streetKeys[s[i]] + numberKeys[n[i]])
    const bucket = key & (buckets - 1)
    const id = ++count
    next[id] = head[bucket]
    head[bucket] = id
    xs[id] = x[i]
    ys[id] = y[i]
    street[id] = s[i]
    number[id] = n[i]
    city[id] = c[i]
    postcode[id] = p[i]
    flags[id] = f[i]
  }
}
points.close()

const numeric = Int32Array.from(numbers, value => /^(0|[1-9][0-9]{0,8})$/.test(value) ? Number(value) + 1 : 0)
const scratch = Buffer.alloc(16 << 20)
let cursor
function uint(value) {
  while (value > 127) {
    scratch[cursor++] = value | 128
    value >>>= 7
  }
  scratch[cursor++] = value
}
function string(text) {
  uint(Buffer.byteLength(text))
  cursor += scratch.write(text, cursor)
}
function delta(value) {
  uint(((value << 1) ^ (value >> 31)) >>> 0)
}

// Group every possible split of the same text together. Oversized buckets
// omit whole groups, so an exact hit never hides another interpretation.
function encode(bucket, capacity) {
  const groups = new Map()
  for (let id = head[bucket]; id; id = next[id]) {
    const key = seed[city[id]] ^ (streetKeys[street[id]] + numberKeys[number[id]])
    let group = groups.get(key)
    if (!group) groups.set(key, group = [])
    group.push(id)
  }
  cursor = 0
  const ends = [0]
  const counts = [0]
  for (const group of [...groups.values()].sort((a, b) => a.length - b.length)) {
    if (group.length > capacity || cursor > 2 * capacity) break
    // The linked list runs backwards. Restore the original order for ties.
    let x = 0, y = 0, last = 0
    for (let i = group.length - 1; i >= 0; i--) {
      const id = group[i]
      const names = !last || street[id] !== street[last] || city[id] !== city[last]
      const postal = !last || postcode[id] !== postcode[last]
      scratch[cursor++] = (flags[id] & 3) | (names ? 4 : 0) | (postal ? 8 : 0)
      if (names) {
        x = y = 0
        string(streets[street[id]])
        string(cities[city[id]])
      }
      if (postal) string(codes[postcode[id]])
      const n = numeric[number[id]]
      uint(n)
      if (!n) string(numbers[number[id]])
      delta(xs[id] - x)
      delta(ys[id] - y)
      x = xs[id]
      y = ys[id]
      last = id
    }
    ends.push(cursor)
    counts.push(counts.at(-1) + group.length)
  }
  let n = ends.length - 1
  for (;;) {
    const bytes = zstdCompressSync(scratch.subarray(0, ends[n]))
    if (bytes.length <= capacity) return { bytes, count: counts[n] }
    const limit = ends[n] * capacity / bytes.length
    do n--
    while (ends[n] > limit)
  }
}

const size = 20480
const perFile = 16384
let indexed = 0
for (let first = 0; first < buckets; first += perFile) {
  const data = Buffer.alloc(perFile * size)
  for (let i = 0; i < perFile; i++) {
    const item = encode(first + i, size - 2)
    data.writeUInt16LE(item.bytes.length, i * size)
    item.bytes.copy(data, i * size + 2)
    indexed += item.count
  }
  const digest = createHash("sha256").update(data).digest("hex")
  const file = output + "/forward-" + digest.slice(0, 16) + ".bin"
  writeFileSync(file, data)
  console.log(first, digest, file, indexed)
}
