// Post-scoring diagnostic. A retrieval engine can only return a stored point.
// Identical GPS inputs also force a choice if several houses share that point.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { eachRow, root } from "./data.mjs"
import { decode } from "./codec.mjs"
import { numberKey, streetKey } from "./names.mjs"
import { fileHash, hash, json, roster, save } from "./metrics.mjs"
import { open, metres } from "./search.mjs"

function measure(city, variant) {
  const dir = join(root, "runs", variant)
  const row = json(join(dir, city.id + ".json"))
  const run = row.runs.find((r) => r.radius === 2)
  const bytes = readFileSync(join(dir, "2", city.id + ".gca"))
  assert.equal(hash(bytes), run.sha256)
  const idx = open(decode(bytes))
  const { lon, lat } = idx.data
  const at = new Map()
  let missing = 0,
    distant = 0,
    collisions = 0
  const n = eachRow(city, "audit", (street, number, _, x, y) => {
    const road = idx.streets.get(streetKey(city.cc, street))
    const key = idx.byName.get(road)?.get(numberKey(city.cc, number))
    if (key === undefined) {
      missing++
      return
    }
    let i = key
    while (i !== -1 && metres(lon[i], lat[i], x / 1e6, y / 1e6) > 100) i = idx.nextHouse[i]
    if (i === -1) {
      distant++
      return
    }
    // The first posting uniquely identifies a normalized address. Only
    // allocate a histogram for coordinates shared by multiple requests.
    const point = x + "," + y
    const first = at.get(point)
    if (first === undefined) at.set(point, key)
    else {
      const counts = typeof first === "number" ? new Map([[first, 1]]) : first
      counts.set(key, (counts.get(key) ?? 0) + 1)
      at.set(point, counts)
    }
  })
  for (const counts of at.values()) {
    if (typeof counts === "number") continue
    let total = 0,
      best = 0
    for (const value of counts.values()) {
      total += value
      best = Math.max(best, value)
    }
    collisions += total - best
  }
  const supported = n - missing - distant
  const ceiling = supported - collisions
  assert(run.all.reverse <= ceiling && run.all.strict <= supported)
  return {
    n,
    missing,
    distant,
    supported,
    collisions,
    ceiling,
    hits: run.all.reverse,
    remaining: ceiling - run.all.reverse,
  }
}

// Lower sum for twice the normal tail. Round the lower endpoint up to
// a thousandth, use right rectangles, then omit the tail past 8 sigma.
const tail = new Float64Array(8001)
for (let j = 8000; j > 0; j--)
  tail[j - 1] = tail[j] + (Math.sqrt(2 / Math.PI) * Math.exp(-0.5 * (j / 1000) ** 2)) / 1000

const sigmas = [2, 5, 10]

// A label occurs at most once per layer. Each row links to at most one
// earlier row in its layer, forming a forest. At a fixed observation, root
// each tree at the winning label if present. Every edge's density overlap
// is bounded above by a distinct incorrect child's density. Integrating
// those minima gives a lower bound on total mistakes for a single fix.
function noise(city) {
  const n = city.osmComplete
  assert(n > 0)
  const occurrences = new Map(),
    grid = new Map()
  const x = new Float64Array(n),
    y = new Float64Array(n),
    cos = new Float64Array(n)
  const layer = new Uint32Array(n),
    next = new Int32Array(n)
  const stride = 1 << 21
  const width = Math.cos((city.y * Math.PI) / 180) / 35
  const errors = sigmas.map(() => 0)
  let i = 0,
    edges = 0
  eachRow(city, "audit", (street, number, _, a, b) => {
    assert(Math.abs(b) < 90e6)
    const key = streetKey(city.cc, street) + "\0" + numberKey(city.cc, number)
    layer[i] = occurrences.get(key) ?? 0
    occurrences.set(key, layer[i] + 1)
    x[i] = (a / 1e6) * 111195
    y[i] = (b / 1e6) * 111195
    cos[i] = Math.cos(((b / 1e6) * Math.PI) / 180)
    const tile = Math.floor(x[i] * width) * stride + Math.floor(y[i] / 35)
    let best = Infinity,
      ratio = 0
    // Missing an edge only loosens the bound. Search nearby cells to
    // avoid an all-pairs comparison in dense cities.
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let j = grid.get(tile + dx * stride + dy) ?? -1; j !== -1; j = next[j]) {
          if (layer[j] !== layer[i]) continue
          // Both Gaussians dominate a common, narrower longitude kernel
          // multiplied by the ratio of longitude standard deviations.
          const c = Math.max(cos[i], cos[j])
          const d2 = (x[i] - x[j]) ** 2 * c ** 2 + (y[i] - y[j]) ** 2
          if (d2 < best) {
            best = d2
            ratio = Math.min(cos[i], cos[j]) / c
          }
        }
      }
    }
    if (Number.isFinite(best)) {
      edges++
      const d = Math.sqrt(best)
      for (let j = 0; j < sigmas.length; j++) errors[j] += ratio * (tail[Math.ceil((500 * d) / sigmas[j])] ?? 0)
    }
    next[i] = grid.get(tile) ?? -1
    grid.set(tile, i++)
  })
  assert.equal(i, n)
  return { n, edges, errors }
}

export function uncertainty(cities) {
  assert(cities.length > 0)
  const manifest = json(join(root, "records/audit/manifest.json"))
  const rates = sigmas.map((sigma) => ({ sigma, pooled: 1, mean: 1 }))
  const n = cities.reduce((s, c) => s + c.osmComplete, 0)
  let edges = 0
  for (const city of cities) {
    const path = join(root, "records/audit", city.id + ".tsv")
    assert.equal(fileHash(path), manifest.cities[city.id][1])
    const row = noise(city)
    edges += row.edges
    for (const [i, rate] of rates.entries()) {
      rate.pooled -= row.errors[i] / n
      rate.mean -= row.errors[i] / row.n / cities.length
    }
  }
  return { n, edges, cities: cities.length, rates }
}

if (import.meta.main) {
  const cities = roster("full").filter((c) => c.split !== "tune")
  assert.equal(cities.length, 1000)
  const report = { noise: uncertainty(cities) }
  console.log("Expected accuracy bounds for a single fix", report.noise)
  for (const variant of ["joint/fusion", "small/photon"]) {
    const totals = {}
    for (const city of cities) {
      const row = measure(city, variant)
      for (const [key, count] of Object.entries(row)) totals[key] = (totals[key] ?? 0) + count
    }
    report[variant] = totals
    console.log(variant, totals)
  }
  save(join(root, "reports/limits.json"), report)
}
