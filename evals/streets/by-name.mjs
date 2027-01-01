// Find the owning block of an address without loading the planet or gazetteer.
import { hash } from "node:crypto"
import { crc32 } from "node:zlib"
import { closeSync, openSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { bandFile, budget, openBlock } from "./blocks.mjs"
import { plain, streetForms, numberKey } from "./names.mjs"
import { readBytes } from "./world.mjs"
import { root } from "./data.mjs"

export function streetId(city, street) {
  const value = hash("sha256", city + "\t" + street, "buffer")
  return [value.readUInt32LE() >>> 10, value.readUInt32LE(4)]
}

export function houseId(key) {
  return /^(0|[1-9]\d{0,8})$/.test(key) ? Number(key) : (crc32(key) | 0x80000000) >>> 0
}

// Try numeric boundaries first without ruling out spaces or commas inside
// a house number. Each hypothesis is checked against the actual stored text.
function* splits(q) {
  const fields = q.trim().split(/[,，]/)
  for (let k = fields.length - 1; k > 0; k--) {
    const city = fields.slice(k).join(",").trim()
    const words = fields.slice(0, k).join(",").trim().split(/\s+/)
    for (let i = 1; i < words.length; i++) {
      const suffix = words.slice(-i).join(" "),
        prefix = words.slice(0, i).join(" ")
      if (/\p{N}/u.test(suffix)) yield [words.slice(0, -i).join(" "), suffix, city]
      if (/\p{N}/u.test(prefix)) yield [words.slice(i).join(" "), prefix, city]
    }
    for (let i = words.length - 1; i > 0; i--) {
      const left = words.slice(0, i).join(" "),
        right = words.slice(i).join(" ")
      if (!/\p{N}/u.test(right)) yield [left, right, city]
      if (!/\p{N}/u.test(left)) yield [right, left, city]
    }
  }
}

function* keys(q) {
  const parts = typeof q === "string" ? Array.from(splits(q)) : [q]
  const tried = new Set()
  for (const alias of [false, true])
    for (const [street, number, town] of parts) {
      const city = plain(town),
        home = numberKey("", String(number))
      if (!city || !home) continue
      for (const name of alias ? streetForms(street) : [plain(street)]) {
        const id = city + "\t" + name + "\t" + home
        if (!name || tried.has(id)) continue
        tried.add(id)
        yield { city, name, home, number, street }
      }
    }
}

function* select({ city, name, home }, read) {
  const [bucket, tag] = streetId(city, name)
  const slots = yield* read({ file: "streets.idx", offset: bucket * 4, length: 8 })
  const first = slots.readUInt32LE()
  const count = slots.readUInt32LE(4) - first
  if (!count) return
  const chunk = yield* read({ file: "streets.bin", offset: first * 8, length: count * 8 })
  for (let i = 0; i < chunk.length; i += 8) {
    if (chunk.readUInt32LE(i) !== tag) continue
    const value = chunk.readUInt32LE(i + 4)
    if (value >>> 31) return value & 0x7fffffff
    // A run continues through a gap until the next known number changes
    // blocks. A nonexistent number will be rejected by inspecting the body.
    const house = houseId(home)
    const offset = value * 8
    // A change list always has at least two runs. Read both in one range.
    const start = yield* read({ file: "changes.bin", offset, length: 16 })
    if (house < start.readUInt32LE(8)) return start.readUInt32LE(4)
    let route = start.readUInt32LE(12),
      lo = 2,
      hi = start.readUInt32LE()
    while (hi - lo > 16) {
      const mid = (lo + hi) >>> 1
      const row = yield* read({ file: "changes.bin", offset: offset + mid * 8, length: 8 })
      if (row.readUInt32LE() <= house) {
        route = row.readUInt32LE(4)
        lo = mid + 1
      } else hi = mid
    }
    if (lo < hi) {
      const list = yield* read({ file: "changes.bin", offset: offset + lo * 8, length: 8 * (hi - lo) })
      for (let j = 0; j < list.length && list.readUInt32LE(j) <= house; j += 8) route = list.readUInt32LE(j + 4)
    }
    return route
  }
}

function matches(block, key) {
  const hits = []
  for (const p of block.search(key.name, key.number)) {
    if (plain(p.city) !== key.city) continue
    const street = p.street || p.place
    const score =
      16 * Number(!p.cc) +
      8 * Number(p.node) +
      4 * Number(p.number === key.number) +
      2 * Number(street === key.street) +
      Number(!!p.postcode)
    hits.push({ p, score })
  }
  const best = []
  for (const { p } of hits.sort((a, b) => b.score - a.score)) {
    if (best.some((b) => b.lon === p.lon && b.lat === p.lat && b.number === p.number)) continue
    best.push(p)
    if (best.length === 5) break
  }
  return best
}

export function* routeAddress(q) {
  let bytes = 0,
    count = 0,
    loaded = 0
  const exhausted = {}
  function* read(r) {
    if (bytes + r.length > budget) throw exhausted
    count++
    bytes += r.length
    const buffer = yield r
    if (buffer.length !== r.length) throw Error("Truncated address index")
    return buffer
  }
  const seen = new Map()
  try {
    for (const key of keys(q)) {
      const id = yield* select(key, read)
      if (id === undefined) continue
      if (!seen.has(id)) {
        const pos = yield* read({ file: "blocks.idx", offset: id * 8, length: 8 })
        const data = yield* read({
          file: bandFile(pos.readUInt16LE()),
          offset: pos.readUInt32LE(4),
          length: pos.readUInt16LE(2),
        })
        loaded++
        seen.set(id, { data, block: openBlock(data) })
      }
      const { data, block } = seen.get(id)
      const hits = matches(block, key)
      if (hits.length) return { data, hits, bytes, count, loaded, reason: "found" }
    }
  } catch (e) {
    if (e !== exhausted) throw e
    return { hits: [], bytes, count, loaded, reason: "budget" }
  }
  return { hits: [], bytes, count, loaded, reason: loaded ? "absent number" : "no street" }
}

export function lookupAddress(dir, query) {
  const files = new Map()
  const route = routeAddress(query)
  try {
    let next = route.next()
    while (!next.done) {
      const { file, offset, length } = next.value
      if (!files.has(file)) files.set(file, openSync(join(dir, file), "r"))
      next = route.next(readBytes(files.get(file), offset, length))
    }
    return next.value
  } finally {
    for (const fd of files.values()) closeSync(fd)
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" }, folder: { type: "string", default: join(root, "blocks") } },
  })
  if (![1, 3].includes(positionals.length)) throw Error("Supply one address string or a street, number and city")
  const { data, ...result } = lookupAddress(values.folder, positionals.length === 1 ? positionals[0] : positionals)
  if (values.out) {
    if (!data) throw Error("Address not found. Nothing written.")
    writeFileSync(values.out, data)
  }
  console.log(JSON.stringify(result, null, 2))
}
