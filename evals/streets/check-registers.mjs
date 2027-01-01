// Run through check-registers.py. Only the query labels or GPS fix go to the router.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { plain } from "./names.mjs"
import { openRegisters } from "./registers.mjs"

const [official, synthetic] = process.argv.slice(2)
const edge = openRegisters(synthetic)
try {
  const search = city => edge.addresses({ street: "STRASSE", number: "07", city })
  assert.deepEqual(search("n000").map(r => r.cc).sort(), ["AA", "AA", "BB"])
  assert.deepEqual(search("N255").map(r => r.city), ["N255"])
  assert.deepEqual(search("Absent"), [])
  assert.deepEqual(edge.reverse(0.999999, 0, 2, 2).map(r => r.cc), ["AA", "BB"])
  assert.deepEqual(edge.reverse(-179.999999, 0, 2, 2).map(r => r.number), ["8", "9"])
  assert.equal(edge.reverse(0, 89.9995, 1, 100)[0]?.number, "10")
  assert.equal(edge.reverse(130, -90, 1, 1)[0]?.number, "11")
} finally {
  edge.close()
}

const registers = openRegisters(official)
const samples = JSON.parse(readFileSync(0))
const stats = { omitted: 0, duplicates: 0, numberOnly: 0, noCity: 0, emptyFold: 0, crossed: 0 }
const examples = {}
const countries = new Set(), files = new Set()
function score(name, rows, source, match) {
  const result = stats[name] ??= { queries: 0, member: 0, first: 0, firstPoint: 0, firstLabel: 0, firstCity: 0, multiple: 0 }
  result.queries++
  assert.equal(rows.filter(match).length, 1, JSON.stringify({ source, name, first: rows[0] }))
  result.member++
  if (match(rows[0])) result.first++
  else examples[name] ??= { source, first: rows[0] }
  if (rows[0].lon === source.x / 1e6 && rows[0].lat === source.y / 1e6) result.firstPoint++
  if (rows[0].city === source.city) result.firstCity++
  if (sameLabel(rows[0], source)) result.firstLabel++
  if (rows.length > 1) result.multiple++
}
function sameLabel(row, source) {
  return ["cc", "street", "number", "postcode", "city"].every(key => row[key] === source[key])
}

try {
  for (const source of samples) {
    const { cc, file, street, number, city, x, y, n } = source
    const lon = x / 1e6, lat = y / 1e6
    const match = row => row.lon === lon && row.lat === lat && sameLabel(row, source)
    const near = registers.reverse(lon, lat, Infinity, 0.01)
    const hits = registers.addresses({ street, number, city })
    if (!number) {
      assert(!near.some(match) && !hits.length)
      stats.omitted++
      continue
    }
    score("reverse", near, source, match)
    if (n > 1) stats.duplicates++
    if (Math.abs(x % 1000000) < 20) {
      const across = Math.trunc(lon) + (lon < Math.trunc(lon) ? 0.00001 : -0.00001)
      assert(registers.reverse(across, lat, Infinity, 4).some(match))
      stats.crossed++
    }
    if (!street || !city) {
      assert.equal(hits.length, 0)
      if (!street) stats.numberOnly++
      if (!city) stats.noCity++
    } else if (!plain(street) || !plain(number) || !plain(city)) {
      stats.emptyFold++
    } else {
      score("forward", hits, source, match)
      countries.add(cc)
      files.add(file)
    }
  }
} finally {
  registers.close()
}
assert.equal(countries.size, 41)
assert.equal(files.size, 64)
for (const key of ["omitted", "duplicates", "numberOnly", "noCity", "crossed"]) assert(stats[key] > 0, key)
console.log(JSON.stringify({ countries: countries.size, shards: files.size, stats, examples }))
