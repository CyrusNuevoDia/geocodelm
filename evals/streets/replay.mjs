// Both endpoints see only the string or coordinate pair the client sent.
// Public, prospective and development cases go through the same callable.
import { hash as digest, serviceIdentity } from "./identity.mjs"
import { cpus, arch, platform } from "node:os"
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { openGeocoder } from "./query.mjs"

const root = "datasets/streets/scratch"
const {
  values: { world, towns, registers, input, out },
} = parseArgs({
  options: {
    world: { type: "string", default: root + "/atlas" },
    towns: { type: "string", default: root + "/towns" },
    registers: { type: "string" },
    input: { type: "string" },
    out: { type: "string", default: root + "/rivals/development" },
  },
})
if (input && out === root + "/rivals/development") throw Error("Supply --out for a masked replay")
mkdirSync(out, { recursive: true })
const identity = serviceIdentity(world, towns, registers)
const development = input
  ? null
  : readFileSync(root + "/rivals/dev.jsonl", "utf8")
      .trimEnd()
      .split("\n")
      .map(JSON.parse)
const init = performance.now()
const geo = openGeocoder(world, towns, registers)
const timing = {
  openMS: performance.now() - init,
  node: process.version,
  world,
  towns,
  registers,
  input,
  ...identity,
  cpu: cpus()[0].model,
  arch: arch(),
  OS: platform(),
}

try {
  for (const direction of ["forward", "reverse"]) {
    const forward = direction === "forward"
    const raw = input ? readFileSync(join(input, direction + ".jsonl")) : null
    const items = input
      ? raw.toString("utf8").trimEnd().split("\n").map(JSON.parse)
      : forward
        ? development.map(({ id, q }) => ({ id, q }))
        : development.filter((r) => r.number).map(({ id, x, y }) => ({ id, lon: x, lat: y }))
    const durations = new Float64Array(items.length)
    const file = join(out, direction + ".jsonl")
    const fd = openSync(file + ".tmp", "w")
    let errors = 0,
      batch = ""
    const started = performance.now()
    try {
      for (const [i, { id, q, lon, lat }] of items.entries()) {
        const before = performance.now()
        let hits = [],
          error
        try {
          hits = forward ? geo.search(q, 5) : geo.reverse(lon, lat, 5)
        } catch (e) {
          error = String(e)
          errors++
        }
        const ms = performance.now() - before
        durations[i] = ms
        batch += JSON.stringify({ id, hits, ms, error }) + "\n"
        if (batch.length >= 1_000_000) {
          writeFileSync(fd, batch)
          batch = ""
        }
        if ((i + 1) % 25000 === 0)
          console.log(direction, i + 1, Math.round((performance.now() - started) / 1000), "s")
      }
      writeFileSync(fd, batch)
    } finally {
      closeSync(fd)
    }
    renameSync(file + ".tmp", file)
    const elapsedMS = performance.now() - started
    durations.sort()
    const value = (p) => durations[Math.floor(p * (items.length - 1))]
    timing[direction] = {
      n: items.length,
      errors,
      elapsedMS,
      p50: value(0.5),
      p95: value(0.95),
      p99: value(0.99),
      max: value(1),
      queryMS: durations.reduce((a, b) => a + b),
      maxRSSKiB: process.resourceUsage().maxRSS,
      inputSHA256: raw && digest(raw),
      outputSHA256: digest(readFileSync(file)),
    }
    console.log(direction, timing[direction])
    if (errors) process.exitCode = 1
  }
} finally {
  geo.close()
}
writeFileSync(join(out, "timing.json"), JSON.stringify(timing, null, 2) + "\n")
