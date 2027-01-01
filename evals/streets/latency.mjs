// One fresh process per file. Count disk read, decompression and all search
// structures in open time. The OS file cache is allowed to be warm.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { cpus, arch, platform, release, totalmem } from "node:os"
import { join } from "node:path"
import { queries, root } from "./data.mjs"
import { openCity } from "./lookup.mjs"
import { hash, json, roster, save } from "./metrics.mjs"

function measure(action, items) {
  let responses = 0
  const times = new Float64Array(items.length)
  const start = performance.now()
  for (let i = 0; i < items.length; i++) {
    const before = performance.now()
    const hit = action(items[i])
    times[i] = performance.now() - before
    if (hit) responses++
  }
  const elapsed = performance.now() - start
  times.sort()
  const quantile = (p) => times[Math.ceil(p * items.length) - 1]
  return {
    n: times.length,
    responses,
    p50: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    requestsPerSec: (1000 * items.length) / elapsed,
  }
}

function trial(path) {
  const items = json(0)
  const before = performance.now()
  const bytes = readFileSync(path)
  const readMS = performance.now() - before
  const engine = openCity(bytes)
  const openMS = performance.now() - before
  const forward = (q) => engine.search(q.street, q.number)[0]
  const reverse = (q) => engine.reverse(q.x, q.y)
  const first = measure(forward, items.slice(0, 1)).p50
  const next = measure(reverse, items.slice(0, 1)).p50
  const cases = items.slice(1)
  const warmup = Math.min(1000, Math.floor(cases.length / 3))
  for (const q of cases.splice(0, warmup)) {
    forward(q)
    reverse(q)
  }
  const times = { forward: measure(forward, cases), reverse: measure(reverse, cases) }
  return {
    id: engine.city.id,
    bytes: bytes.length,
    sha256: hash(bytes),
    openMS,
    readMS,
    firstForwardMS: first,
    firstReverseMS: next,
    warmup,
    ...times,
    maxRSSKiB: process.resourceUsage().maxRSS,
  }
}

if (process.argv[2] === "--trial") console.log(JSON.stringify(trial(process.argv[3])))
else {
  const cities = roster("full").filter((c) => c.split !== "tune")
  const runs = (variant, id) => json(join(root, "runs", variant, id + ".json")).runs
  const ranked = cities
    .map((city) => ({ city, bytes: runs("joint/fusion", city.id).find((r) => r.radius === 2).bytes }))
    .sort((a, b) => a.bytes - b.bytes)
  const hardware = {
    arch: arch(),
    cpu: cpus()[0].model,
    cores: cpus().length,
    memory: totalmem(),
    OS: platform() + " " + release(),
    node: process.version,
  }
  const results = []
  // Keep city selection independent of hit rates. Include a real download
  // just inside the requested cap, even when its joint file is much larger.
  const capped = cities
    .map((city) => ({ city, bytes: runs("small/photon", city.id).find((r) => r.radius === 2).bytes }))
    .filter((r) => r.bytes <= 32000)
    .sort((a, b) => b.bytes - a.bytes)[0]
  const samples = [50, 95, 99, 100].map((p) => ({
    sample: "p" + p,
    city: ranked[Math.ceil((p / 100) * ranked.length) - 1].city,
  }))
  samples.push({ sample: "32KB", city: capped.city })
  for (const { sample, city } of samples) {
    const items = queries(city, "audit", 6001)
    for (const [variant, radius] of [
      ["joint/fusion", 0],
      ["joint/fusion", 1],
      ["joint/fusion", 2],
      ["small/photon", 2],
      ["small/photon", 99],
    ]) {
      const path = join(root, "runs", variant, String(radius), city.id + ".gca")
      const row = {
        sample,
        name: city.name,
        cc: city.cc,
        variant,
        radius,
        ...JSON.parse(
          execFileSync(process.execPath, ["--max-old-space-size=12000", process.argv[1], "--trial", path], {
            input: JSON.stringify(items),
          }),
        ),
      }
      assert.equal(row.id, city.id)
      assert.equal(row.sha256, runs(variant, city.id).find((r) => r.radius === radius).sha256)
      results.push(row)
      console.log(city.name, variant, radius, row.openMS, row.forward.p50, row.reverse.p50)
    }
  }
  save(join(root, "reports/latency.json"), { hardware, results })
}
