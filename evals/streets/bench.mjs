import assert from "node:assert/strict"
import { hash as checksum, fileHash } from "./identity.mjs"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { collect, compact, queries, root } from "./data.mjs"
import { encodeLabels, encode, decode } from "./codec.mjs"
import { numberKey, streetKey } from "./names.mjs"
import { open, metres, spatial, house } from "./search.mjs"
import { prepare as reverse } from "./reverse.mjs"

const { values: options } = parseArgs({
  options: {
    split: { type: "string", default: "tune" },
    profile: { type: "string", default: "reg" },
    job: { type: "string", default: "0/1" },
    run: { type: "string", default: "development" },
    match: { type: "string", default: "./match.mjs" },
    limit: { type: "string" },
    radii: { type: "string", default: "0,0.5,2,10,50" },
    layer: { type: "string", default: "osm" },
    compact: { type: "boolean", default: false },
    save: { type: "string", default: "" },
    quality: { type: "string", default: "11" },
  },
})
const { prepare } = await import(options.match)
const layers = { reg: ["reg"], archive: ["reg", "old"], photon: ["photon"], fusion: ["reg", "photon"] }[
  options.profile
]
const radii = options.radii.split(",").map(Number)
const [part, jobs] = options.job.split("/").map(Number)
const roster = readFileSync(root + "/panel.json")
const extra = ["additional", "sparse"].includes(options.split)
assert.equal(
  checksum(roster),
  extra
    ? "c4cfa427845a9f6b4f2e7bbb1c47c2665eb74121031fc177038c16fcc28a45eb"
    : "f605964ad482f77a56a5fc9560d1ca52d1ca5c66f5abddcb520cea31cb3677f7",
)
assert(layers && part >= 0 && jobs > part && radii.every((r) => r === 0 || (r >= 0.1 && r < 1000)))
assert(extra || ["tune", "pilot", "expansion"].includes(options.split))
assert(options.split === "tune" || (!options.limit && options.match === "./match.mjs"))
const cities = JSON.parse(roster).filter((c) => c.split === options.split)
const folder = root + "/runs/" + options.run + "/" + options.profile
mkdirSync(folder, { recursive: true })
const sourceFiles = [
  "data.mjs",
  "codec.mjs",
  "names.mjs",
  "positions.mjs",
  "coarse.mjs",
  "search.mjs",
  "reverse.mjs",
  "bench.mjs",
  "identity.mjs",
  options.match,
]
const sourceDigest = checksum(Buffer.concat(sourceFiles.map((f) => readFileSync(new URL(f, import.meta.url)))))
const { job, split, ...config } = options

const sorted = cities.slice().sort((a, b) => b.osmComplete - a.osmComplete)
const workers = Array.from({ length: jobs }, () => ({ n: 0, list: [] }))
for (const city of sorted) {
  const worker = workers.reduce((a, b) => (a.n <= b.n ? a : b))
  worker.n += city.osmComplete + city.regComplete / 4
  worker.list.push(city)
}
for (const city of workers[part].list) {
  const file = folder + "/" + city.id + ".json"
  const inputSHA256 = Object.fromEntries(
    [...layers, options.layer].map((layer) => [
      layer,
      fileHash(root + "/records/" + layer + "/" + city.id + ".tsv"),
    ]),
  )
  const format = checksum(JSON.stringify([config, sourceDigest, inputSHA256]))
  if (existsSync(file)) {
    const existing = JSON.parse(readFileSync(file))
    assert.equal(existing.format, format, "Stale experiment, choose a new run name")
    continue
  }
  const start = performance.now()
  const table = collect(city, layers)
  if (options.compact) compact(table)
  const count = table.lat.length
  const metadata = encodeLabels(table, Number(options.quality))
  const tests = queries(city, options.layer, Number(options.limit ?? Infinity))
  const jitter = gaussian(city.id)
  for (const q of tests) {
    q.key = numberKey(city.cc, q.number)
    q.road = streetKey(city.cc, q.street)
    const [dx, dy] = jitter()
    q.noisyX = q.x + (10 * dx) / (111195 * Math.cos((q.y * Math.PI) / 180))
    q.noisyY = q.y + (10 * dy) / 111195
  }
  const result = {
    unavoidable: options.limit ? null : collisions(tests),
    format,
    sourceDigest,
    inputSHA256,
    config,
    id: city.id,
    cc: city.cc,
    name: city.name,
    split: city.split,
    n: tests.length,
    records: count,
    metadata: metadata.length,
    runs: [],
  }
  for (const radius of radii) {
    const encoded = encode(table, radius, Number(options.quality), metadata)
    const begin = performance.now()
    const data = decode(encoded)
    const decodeMS = performance.now() - begin
    const maxError = verify(table, data, radius)
    if (options.save.split(",").includes(String(radius))) {
      const output = folder + "/" + radius
      mkdirSync(output, { recursive: true })
      writeFileSync(output + "/" + city.id + ".gca", encoded)
    }
    const init = performance.now()
    const idx = open(data)
    const grid = spatial(data)
    const lookup = prepare(idx)
    const locate = reverse(idx, grid)
    const start = performance.now()
    const stats = score(tests, idx, grid, lookup, locate)
    result.runs.push({
      radius,
      bytes: encoded.length,
      sha256: checksum(encoded),
      maxError,
      decodeMS,
      openMS: start - init,
      scoreMS: performance.now() - start,
      ...stats,
    })
  }
  writeFileSync(file + ".tmp", JSON.stringify(result))
  renameSync(file + ".tmp", file)
  console.log(
    city.id,
    city.name,
    count,
    tests.length,
    Math.round(performance.now() - start),
    result.runs.map((r) => [r.radius, r.bytes, r.all.forward, r.all.reverse].join("/")).join(" "),
  )
}

// An identical request gets one answer. Every pair of test points that
// answer could cover must be within 200 m of each other. The largest
// neighbourhood is an optimistic bound, even if no single centre exists.
// Export orders by unmodified request fields, including their original case.
function collisions(rows) {
  let lost = 0
  for (let i = 0; i < rows.length;) {
    const first = rows[i]
    let end = i + 1
    while (end < rows.length && rows[end].street === first.street && rows[end].number === first.number) end++
    if (end - i > 1) {
      let best = 1
      for (let j = i; j < end && best < end - i; j++) {
        const a = rows[j]
        let nearby = 0
        for (let k = i; k < end; k++) {
          const b = rows[k]
          if (metres(a.x, a.y, b.x, b.y) <= 201) nearby++
        }
        best = Math.max(best, nearby)
      }
      lost += end - i - best
    }
    i = end
  }
  return lost
}

function gaussian(id) {
  let seed = (id ^ 0x51f21e) >>> 0
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) + 0.5) / 4294967296
  return () => {
    const rad = Math.sqrt(-2 * Math.log(random()))
    const angle = 2 * Math.PI * random()
    return [rad * Math.cos(angle), rad * Math.sin(angle)]
  }
}

function verify(table, data, radius) {
  const { lon, lat, ...actual } = data
  const { lon: x, lat: y, ...original } = table
  assert.deepEqual(actual, original)
  let max = 0
  for (let i = 0; i < lon.length; i++) max = Math.max(max, metres(x[i], y[i], lon[i], lat[i]))
  if (!(max <= radius)) throw Error("Coordinate error " + max + " exceeds " + radius)
  return max
}

function counts() {
  return {
    n: 0,
    forward: 0,
    top5: 0,
    postal: 0,
    postalHits: 0,
    withPostal: 0,
    point: 0,
    strict: 0,
    raw: 0,
    empty: 0,
    exact: 0,
    reverse: 0,
    street: 0,
    nearNumber: 0,
    revNumber: 0,
    noisyNumber: 0,
    noisyNearNumber: 0,
    nearestEmpty: 0,
    noisyNearEmpty: 0,
    nearest: 0,
    nearStreet: 0,
    sure: 0,
    sureHits: 0,
    noisy: 0,
    noisyStreet: 0,
    noisyNear: 0,
    noisyNearStreet: 0,
    noisySure: 0,
    noisySureHits: 0,
    revEmpty: 0,
    noisyEmpty: 0,
  }
}

function score(tests, idx, grid, lookup, locate) {
  const {
    road,
    keys,
    data: { lon, lat, names },
  } = idx
  const groups = { all: counts(), fresh: counts(), seen: counts(), unseen: counts() }
  for (const q of tests) {
    const f = lookup(q.street, q.number)
    const exact = idx.pick(idx.streets.get(q.road), q.key)
    const near = (i) => i >= 0 && metres(lon[i], lat[i], q.x, q.y) <= 100
    const sameStreet = (i) => i >= 0 && keys[road[i]] === q.road
    const sameNumber = (i) => i >= 0 && idx.key(i) === q.key
    const sameAddress = (i) => sameStreet(i) && sameNumber(i) && near(i)
    const point = near(f),
      forward = point && sameNumber(f)
    const raw = point && names[road[f]] === q.street && house(idx.data, f) === q.number
    const strict = forward && sameStreet(f)
    const top5 = forward || (f >= 0 && sameNumber(f) && idx.choices(f).some(near))
    const specified = q.zip && f >= 0 ? idx.choices(f, q.zip, 1)[0] : f
    const withPostal = specified === f ? forward : near(specified) && sameNumber(specified)
    const nearest = grid.nearest(q.x, q.y),
      noisyNear = grid.nearest(q.noisyX, q.noisyY)
    const r = locate(q.x, q.y, 0),
      jitter = locate(q.noisyX, q.noisyY, 10)
    const correct = sameAddress(r.house),
      noiseHit = sameAddress(jitter.house)
    function add(c) {
      c.n++
      c.point += point
      c.forward += forward
      c.top5 += top5
      c.withPostal += withPostal
      if (q.zip) {
        c.postal++
        c.postalHits += withPostal
      }
      c.strict += strict
      c.raw += raw
      c.empty += f === -1
      c.exact += near(exact)
      c.nearNumber += near(nearest) && sameNumber(nearest)
      c.revNumber += near(r.house) && sameNumber(r.house)
      c.noisyNearNumber += near(noisyNear) && sameNumber(noisyNear)
      c.noisyNumber += near(jitter.house) && sameNumber(jitter.house)
      c.reverse += correct
      c.nearestEmpty += nearest < 0
      c.noisyNearEmpty += noisyNear < 0
      c.nearest += sameAddress(nearest)
      c.nearStreet += sameStreet(nearest)
      c.street += sameStreet(r.street)
      c.revEmpty += r.house < 0
      if (r.confidence >= 0.95) {
        c.sure++
        c.sureHits += correct
      }
      c.noisy += noiseHit
      c.noisyNear += sameAddress(noisyNear)
      c.noisyStreet += sameStreet(jitter.street)
      c.noisyNearStreet += sameStreet(noisyNear)
      c.noisyEmpty += jitter.house < 0
      if (jitter.confidence >= 0.95) {
        c.noisySure++
        c.noisySureHits += noiseHit
      }
    }
    add(groups.all)
    if (q.fresh) add(groups.fresh)
    if (q.seen !== undefined) add(q.seen ? groups.seen : groups.unseen)
  }
  return groups
}
