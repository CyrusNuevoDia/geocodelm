import { readFileSync } from "node:fs"
import { numberKey, streetKey } from "./names.mjs"

export const root = process.env.STREETS ?? "datasets/streets/scratch"
const unpack = (value) => value.slice(1, -1).replaceAll('""', '"')

export function eachRow(city, layer, visit) {
  const path = root + "/records/" + layer + "/" + city.id + ".tsv"
  const contents = readFileSync(path, "utf8")
  let count = 0
  for (let start = 0; start < contents.length;) {
    const end = contents.indexOf("\n", start)
    if (end < 0) throw Error("Missing end of line in " + path)
    const fields = contents.slice(start, end).split("\t")
    visit(
      unpack(fields[0]),
      unpack(fields[1]),
      unpack(fields[2]),
      Number(fields[3]),
      Number(fields[4]),
      fields[5] === "1",
      fields[6] === "1",
      fields[7] === undefined ? undefined : fields[7] === "1",
    )
    count++
    start = end + 1
  }
  const wanted =
    layer === "osm" || layer === "audit" ? city.osmComplete : layer === "reg" ? city.regComplete : null
  if (wanted !== null && count !== wanted)
    throw Error("Unexpected count in " + path + ": " + count + " vs " + wanted)
  return count
}

export function queries(city, layer, cap = Infinity) {
  const rows = []
  let seed = (city.id ^ 716353) >>> 0,
    total = 0
  eachRow(city, layer, (street, number, zip, x, y, node, fresh, seen) => {
    const index =
      total < cap
        ? total
        : Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * (total + 1))
    if (index < cap) rows[index] = { street, number, zip, x: x / 1e6, y: y / 1e6, node, fresh, seen }
    total++
  })
  return rows
}

function compare(a, b) {
  // Trace down the even side and back along the odd side.
  const diff = (a.n & 1) - (b.n & 1)
  return diff || (a.n & 1 ? b.n - a.n : a.n - b.n) || a.tail - b.tail || a.x - b.x || a.y - b.y || a.zip - b.zip
}

function dictionary() {
  const values = new Map([["", 0]])
  return {
    intern(value) {
      let id = values.get(value)
      if (id === undefined) values.set(value, (id = values.size))
      return id
    },
    list: () => [...values.keys()],
  }
}

export function collect(city, layers, read = eachRow) {
  const { cc } = city
  const streets = new Map()
  const tails = dictionary(),
    zips = dictionary()
  let total = 0
  for (const layer of layers) {
    let name, group
    const flag = layer === "reg" ? 1 : 2
    read(city, layer, (street, number, zip, x, y) => {
      if (street !== name) {
        const key = streetKey(cc, street)
        name = street
        if (!streets.has(key)) streets.set(key, { labels: new Map(), flag, rows: [] })
        group = streets.get(key)
        // Keep the common mapped display spelling instead of an abbreviation
        // from the register. Every variant here shares one retrieval key.
        if (group.flag !== flag) {
          group.flag = flag
          group.labels.clear()
        }
      }
      const prefix = /^(?:[1-9]\d{0,7}(?!\d)|0(?!\d))/.exec(number)?.[0] ?? ""
      const n = prefix === "" ? -1 : Number(prefix)
      const tail = tails.intern(number.slice(prefix.length))
      group.labels.set(name, (group.labels.get(name) ?? 0) + 1)
      group.rows.push({ n, tail, zip: zips.intern(zip), x, y, flag })
      total++
    })
  }
  const names = [],
    starts = [0]
  const numbers = new Int32Array(total),
    suffix = new Uint32Array(total),
    postal = new Uint32Array(total)
  const lon = new Float64Array(total),
    lat = new Float64Array(total),
    source = new Uint8Array(total)
  const suffixes = tails.list(),
    postcodes = zips.list()
  let count = 0
  const east = Math.cos((city.y * Math.PI) / 180) * 0.111195
  for (const { labels, rows } of streets.values()) {
    const byNumber = new Map()
    const keep = []
    for (const point of rows) {
      const { n, tail, flag, x, y } = point
      const key = !tail && n >= 0 ? String(n) : numberKey(cc, (n === -1 ? "" : String(n)) + suffixes[tail])
      let same = byNumber.get(key)
      if (!same) byNumber.set(key, (same = []))
      // Don't collapse homonyms far apart. Reserve separate points for them.
      const match = same.find((p) => {
        const r = flag === 2 && p.flag === 1 ? 35 : 0
        return (p.x - x) ** 2 * east ** 2 + (p.y - y) ** 2 * 0.111195 ** 2 <= r * r
      })
      if (match) {
        if (flag === 2 && match.flag === 1) {
          match.n = n
          match.tail = tail
          match.x = x
          match.y = y
        }
        match.flag |= flag
        if (!match.zip) match.zip = point.zip
        continue
      }
      same.push(point)
      keep.push(point)
    }
    names.push([...labels].sort((a, b) => b[1] - a[1])[0][0])
    for (const p of keep.sort(compare)) {
      numbers[count] = p.n
      suffix[count] = p.tail
      postal[count] = p.zip
      source[count] = p.flag
      lon[count] = p.x / 1e6
      lat[count] = p.y / 1e6
      count++
    }
    rows.length = 0
    starts.push(count)
  }
  const trim = (array) => array.subarray(0, count)
  return {
    city: { cc, id: city.id, name: city.name },
    names,
    suffixes,
    postcodes,
    starts,
    numbers: trim(numbers),
    lon: trim(lon),
    lat: trim(lat),
    postal: trim(postal),
    source: trim(source),
    suffix: trim(suffix),
  }
}

// A compact street lookup doesn't need the postcode dictionary. Keep whether
// an earlier map had the address, which both rankers use independently.
export function compact(table) {
  table.postal.fill(0)
  table.postcodes = [""]
  for (let i = 0; i < table.source.length; i++) if (table.source[i] === 3) table.source[i] = 2
}
