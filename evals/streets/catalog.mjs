// One optional neighborhood per GeoNames center. Only builders need the
// catalog. Each emitted file can be copied and queried on its own.
import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Worker, isMainThread, workerData } from "node:worker_threads"
import { extract, windowAround } from "./area.mjs"
import { root } from "./data.mjs"
import { decode } from "./codec.mjs"
import { openCity } from "./lookup.mjs"
import { house } from "./search.mjs"
import { distanceKM, openWorld } from "./world.mjs"
import { csv } from "./metrics.mjs"
import { fileHash, hash, json, save } from "./identity.mjs"

const count = 237941
const output = join(root, "downloads")
const national = join(root, "national")
const config = { fit: 32000, radius: 2 }
const km = 5.103

function plan(limit) {
  const source = "datasets/geonames/cities500.txt"
  const geonames = fileHash(source)
  assert.equal(geonames, json(join(root, "towns/build.json")).sources.cities500)
  const towns = readFileSync(source, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const [id, name, , , latitude, longitude, , , cc] = line.split("\t")
      const lat = Math.round(Number(latitude) * 1e5) / 1e5,
        lon = Math.round(Number(longitude) * 1e5) / 1e5
      return { id, name, cc, lat, lon, order: hash(id).slice(0, 16) }
    })
  assert.equal(towns.length, count)
  assert.equal(new Set(towns.map((t) => t.id)).size, count)
  towns.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : Number(a.id) - Number(b.id)))
  const batches = []
  let start = 0
  for (const end of [100, 1000, count]) {
    const selected = towns
      .slice(start, end)
      .sort((a, b) => (a.cc < b.cc ? -1 : a.cc > b.cc ? 1 : a.lat - b.lat || a.lon - b.lon))
    for (let i = 0; i < selected.length; i += 100) {
      const index = batches.length
      batches.push({ index, towns: selected.slice(i, i + 100), file: join(output, "batches", index + ".json") })
    }
    if (limit === end) break
    start = end
  }
  const modules = [
    "catalog",
    "area",
    "codec",
    "data",
    "positions",
    "coarse",
    "names",
    "search",
    "match",
    "lookup",
    "reverse",
    "world",
    "columns",
  ]
  const code = hash(Buffer.concat(modules.map((m) => readFileSync(new URL(m + ".mjs", import.meta.url)))))
  const sources = [
    join(root, "atlas"),
    ...Object.keys(json(join(national, "catalog.json")))
      .sort()
      .map((cc) => join(national, cc)),
  ]
  const data = hash(sources.map((dir) => fileHash(join(dir, "world.json"))).join(""))
  return { batches, identity: { code, data, geonames, km, ...config } }
}

const fileFor = (town) => join(town.cc, town.id + ".gca")

// Fitting tests multiple radii. Decode each source window only once.
function windowReader(db, box) {
  const points = []
  db.visitArea(box, (p) => points.push(p))
  return {
    visitArea([w, s, e, n], visit) {
      for (const p of points) if (p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n) visit(p)
    },
  }
}

function build(town, osm, reg) {
  const { lon, lat, cc, name } = town
  const opts = { cc, name, ...config, ...windowAround(lon, lat, km) }
  const layers = new Map()
  if (reg) layers.set("reg", windowReader(reg, opts.bounds))
  layers.set("osm", windowReader(osm, opts.bounds))
  const result = extract(opts, layers)
  if (!result) return null
  const { bytes, disk, records } = result
  assert(bytes.length <= config.fit && disk.reverseMetres > 0 && disk.reverseMetres <= 5000)
  const data = decode(bytes)
  assert.equal(records, data.lon.length)
  assert.equal(cc, data.city.cc)
  assert.equal(name, data.city.name)
  assert.deepEqual(data.city.disk, disk)
  let inside = 0,
    first = -1,
    edge = -1
  for (let i = 0; i < records; i++) {
    const m = 1000 * distanceKM(lon, lat, data.lon[i], data.lat[i])
    assert(m <= disk.storedMetres + 3)
    if (m <= disk.reverseMetres) {
      if (!inside) first = i
      inside++
    } else edge = i
  }
  if (!inside) return null
  const city = openCity(bytes)
  const road = data.starts.findIndex((start) => start > first) - 1
  assert(city.search(data.names[road], house(data, first)).length)
  assert(city.reverse(data.lon[first], data.lat[first]))
  if (edge >= 0) assert.equal(city.reverse(data.lon[edge], data.lat[edge]), null)
  mkdirSync(join(output, cc), { recursive: true })
  writeFileSync(join(output, fileFor(town)), bytes)
  return {
    bytes: bytes.length,
    sha256: hash(bytes),
    inside,
    records,
    metres: disk.reverseMetres,
    rimTest: edge >= 0,
  }
}

function work(batches) {
  const catalog = json(join(national, "catalog.json"))
  const osm = openWorld(join(root, "atlas"))
  let cc, register
  try {
    for (const batch of batches) {
      const rows = batch.towns.map((town) => {
        if (cc !== town.cc) {
          register?.close()
          cc = town.cc
          register = catalog[cc] ? openWorld(join(national, cc)) : null
        }
        return { id: town.id, result: build(town, osm, register) }
      })
      save(batch.file + ".tmp", rows)
      renameSync(batch.file + ".tmp", batch.file)
      console.log(batch.index, cc, rows.length, rows.filter((r) => r.result).length)
    }
  } finally {
    register?.close()
    osm.close()
  }
}

async function run({ batches, identity }, jobs) {
  mkdirSync(join(output, "batches"), { recursive: true })
  const manifest = join(output, "inputs.json")
  if (existsSync(manifest))
    assert.deepEqual(json(manifest), identity, "Inputs changed. Use a fresh downloads directory.")
  else save(manifest, identity)
  const todo = batches.filter((b) => !existsSync(b.file))
  await Promise.all(
    Array.from({ length: Math.min(jobs, todo.length) }, async (_, i) => {
      const assigned = todo.filter((_, j) => j % jobs === i)
      const worker = new Worker(new URL(import.meta.url), { workerData: assigned })
      const [code] = await once(worker, "exit")
      assert.equal(code, 0)
    }),
  )
}

export function checkDownloads(limit = count) {
  const { batches, identity } = plan(limit)
  assert.deepEqual(json(join(output, "inputs.json")), identity)
  const rows = []
  let rimTests = 0
  for (const batch of batches) {
    const results = json(batch.file)
    assert.equal(results.length, batch.towns.length)
    for (const [i, { id, result }] of results.entries()) {
      const { cc, name, lon, lat, id: wanted } = batch.towns[i]
      assert.equal(id, wanted)
      const file = fileFor({ cc, id })
      const path = join(output, file)
      if (result) {
        const bytes = readFileSync(path)
        assert.equal(hash(bytes), result.sha256, file)
        assert.equal(bytes.length, result.bytes, file)
        assert(bytes.length <= config.fit && result.inside > 0 && result.records >= result.inside)
        assert(result.metres > 0 && result.metres <= 5000)
        rimTests += Number(result.rimTest)
      } else assert(!existsSync(path), file)
      rows.push({
        id,
        cc,
        name,
        lon,
        lat,
        file: result ? file : "",
        bytes: result?.bytes ?? 0,
        metres: result?.metres ?? 0,
        inside: result?.inside ?? 0,
        records: result?.records ?? 0,
        sha256: result?.sha256 ?? "",
      })
    }
  }
  assert.equal(rows.length, limit)
  csv(join(root, "reports/downloads.csv"), rows)
  const served = rows.filter((r) => r.bytes)
  const summary = {
    centers: limit,
    files: served.length,
    noFile: limit - served.length,
    countries: new Set(served.map((r) => r.cc)).size,
    atLeast100: served.filter((r) => r.inside >= 100).length,
    atLeast1000: served.filter((r) => r.inside >= 1000).length,
    fullRadius: served.filter((r) => r.metres === 5000).length,
    rimTests,
  }
  for (const key of ["bytes", "metres", "inside"]) {
    const v = served.map((r) => r[key]).sort((a, b) => a - b)
    const q = (p) => v[Math.ceil(v.length * p) - 1]
    summary[key] = {
      total: v.reduce((s, n) => s + n, 0),
      min: v[0],
      p05: q(0.05),
      p50: q(0.5),
      p95: q(0.95),
      max: v.at(-1),
    }
  }
  save(join(root, "reports/downloads.json"), summary)
  return summary
}

if (!isMainThread && import.meta.main) work(workerData)
else if (import.meta.main) {
  const limit = Number(process.argv[2] ?? count),
    jobs = Number(process.argv[3] ?? 4)
  assert(
    [100, 1000, count].includes(limit) && Number.isInteger(jobs) && jobs > 0,
    "Expected [100|1000|237941] [jobs]",
  )
  await run(plan(limit), jobs)
  console.log(checkDownloads(limit))
}
