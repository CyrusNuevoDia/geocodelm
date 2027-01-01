import { zstdDecompressSync } from "node:zlib"
import { openSpatial, plain } from "../../../datasets/v5/reader/street.mjs"
import { decode, pages } from "./tiles.mjs"
import { hash } from "./keys.mjs"

const files = [
  [102400, 974507373, "695268d1860689df"],
  [71680, 662353423, "a657e273a2a5662c"],
  [40960, 338517699, "bf25c2c34de68737"],
  [0, 0, "8616c023de394bbd"],
]
const routes = ["routes0-f52ecc2ff1422325", "routes1-9bd5c9af6a64bf75"]
const bandSize = 4096
const bucketSize = 10240

export function spatial(download, context) {
  const read = async (file, offset, length) =>
    Buffer.from(await download("v5/houses/" + file + ".bin", { offset, length }))

  // Both the street table and latitude bands identify the same tiles.
  const locations = () => context.getStore().locations ??= new Map()
  const tile = pages(48, context, async id => {
    const [, base, name] = files.find(([first]) => first <= id)
    const [offset, length] = locations().get(id)
    return decode(await read("tiles-" + name, offset - base, length))
  })
  const band = pages(32, context, id => read("bands-fe7a5862b1631bb6", id * bandSize, bandSize))
  function boundary(key, inclusive) {
    const row = band(Math.floor(key / (72001 * 4)))
    const first = row.readUInt32LE(0)
    const count = row.readUInt32LE(4)
    const before = k => inclusive ? k <= key : k < key
    let lo = 0, hi = count
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (before(row.readUInt32LE(8 + mid * 8))) lo = mid + 1
      else hi = mid
    }
    const state = context.getStore()
    const id = first + lo - 1
    if (!inclusive) state.startTile = Math.max(0, id)
    if (!lo) return 0
    const start = inclusive ? state.startTile ?? id : id
    for (let i = start; i <= id; i++) {
      const at = 12 + 8 * (i - first)
      const offset = row.readUInt32LE(at)
      locations().set(i, [offset, row.readUInt32LE(at + 8) - offset])
    }
    const block = tile(id)
    let j = 0
    while (j < block.count && before(block.key(j))) j++
    return 2 * id + j
  }
  const world = openSpatial({
    count: 273101121,
    begin: key => Math.max(0, boundary(key, false) - 1),
    end: key => boundary(key, true),
    read: page => tile(page >>> 1).read(page % 2),
    names(page, ...ids) {
      const { names } = tile(page >>> 1)
      return ids.map((id, i) => names[i].get(id))
    },
    close() {},
  })

  const head = pages(64, context, id => read(routes[id >>> 14], (id & 16383) * bucketSize, bucketSize))
  const more = pages(32, context, key => {
    const [file, offset, length] = key.split(":").map(Number)
    return read(routes[file], offset, length)
  })
  function candidates({ street, number, city }) {
    const seed = hash(city, 377)
    const id = (hash(street.split(" ", 1)[0]) ^ seed) & 32767
    const key = (hash(street) ^ seed) >>> 0
    const bit = hash(number) & 63
    const result = new Set()
    function scan(data, at, end) {
      for (; at < end; at += 21) {
        const fingerprint = data.readUInt32LE(at)
        if (fingerprint > key) break
        if (fingerprint !== key || !(data[at + 13 + (bit >>> 3)] & (1 << (bit & 7)))) continue
        const index = data.readUIntLE(at + 4, 3)
        locations().set(index, [data.readUInt32LE(at + 7), data.readUInt16LE(at + 11)])
        result.add(index)
      }
    }
    const data = head(id)
    const stop = 4 + data.readUInt16LE(0) * 21
    scan(data, 4, stop)
    const end = stop + 10 * data.readUInt16LE(2)
    for (let at = stop; at < end; at += 10) {
      if (data.readUInt32LE(at) > key) break
      if (at + 10 < end && data.readUInt32LE(at + 10) < key) continue
      const offset = data.readUInt32LE(at + 4)
      const length = data.readUInt16LE(at + 8)
      scan(more([id >>> 14, offset, length].join(":")), 0, length)
    }
    return result
  }

  const centres = pages(32, context, async id => {
    const bytes = await read("centres-c5923ce79014f533", 2349 * id, 2349)
    const rows = zstdDecompressSync(bytes.subarray(2, 2 + bytes.readUInt16LE(0)))
    return new Map(JSON.parse(rows))
  })
  const towns = {
    search(city) {
      const hits = centres(hash(city) % 2048).get(city) ?? []
      return hits.map(([lon, lat]) => ({ match: "exact", lon, lat }))
    },
  }

  function* matches(parts) {
    const { city, street, number } = parts
    if (!plain(city) || !plain(street) || !plain(number)) return
    for (const id of candidates(parts)) {
      const block = tile(id)
      const [streets, numbers, cities] = block.names
      for (let page = 2 * id; page < 2 * id + block.count; page++) {
        const [, , s, h, c] = world.coords.get(page)
        const length = Math.min(1024, world.coords.count - 1024 * page)
        for (let i = 0; i < length; i++) {
          if (streets.get(s[i]) === street && numbers.get(h[i]) === number && cities.get(c[i]) === city) {
            yield world.get(page * 1024 + i)
          }
        }
      }
    }
  }

  // A literal city, street and number outrank any partial match. Check every
  // possible word split and use the ordinary tie-breaker.
  function exact(input) {
    let score = -Infinity, first
    const hits = []
    for (const parts of world.parse(input.trim())) {
      for (const hit of matches(parts)) {
        const rank = world.rank(hit, parts, false)
        if (rank > score) {
          score = rank
          hits.length = 0
          first = parts
        }
        if (rank === score) hits.push(hit)
      }
    }
    if (hits.length) return [world.preferred(hits, first, towns) ?? hits[0]]

    // Number lists must share the same street, point, postcode and city.
    // Let the full search resolve ambiguous anchors and partial matches.
    for (const { street, city, numbers } of world.lists(input)) {
      if (new Set(numbers).size !== numbers.length) continue
      const groups = numbers.map(number => [...matches({ city, street, number })])
      const homes = groups[0].filter(home => {
        if (!home.street) return false
        return groups.slice(1).every(group => group.some(hit =>
          hit.lon === home.lon && hit.lat === home.lat && hit.postcode === home.postcode && hit.street === home.street))
      })
      const [first] = homes
      if (first && homes.every(hit => hit.lon === first.lon && hit.lat === first.lat && hit.postcode === first.postcode && hit.node === first.node)) return [first]
    }
  }

  return { exact, reverse: (lat, lon, limit = 1) => world.reverse(lon, lat, limit) }
}
