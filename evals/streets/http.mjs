// Exercise the primary model through Capillary's pinned, unmodified Go client.
// Only the client and the offline comparison use the public query files.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import { cpus } from "node:os"
import { join, resolve } from "node:path"
import { Worker, isMainThread, parentPort } from "node:worker_threads"
import { root } from "./data.mjs"
import { fileHash, hash, json, save, serviceIdentity } from "./identity.mjs"
import { openGeocoder } from "./query.mjs"

const atlas = join(root, "atlas")
const towns = join(root, "towns")
const source = "datasets/streets/src/capillary/world-20261230"
const output = resolve(root, "rivals/http")
const threads = 4

function serve() {
  const geo = openGeocoder(atlas, towns)
  parentPort.on("message", (url) => {
    const { pathname, searchParams: params } = new URL(url, "http://localhost")
    assert.equal(params.get("limit"), "5")
    const hits =
      pathname === "/api"
        ? geo.search(params.get("q"), 5)
        : geo.reverse(Number(params.get("lon")), Number(params.get("lat")), 5)
    const features = hits.map(({ lon, lat, number, ...labels }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { ...labels, housenumber: number },
    }))
    parentPort.postMessage(JSON.stringify({ type: "FeatureCollection", features }))
  })
  parentPort.postMessage("ready")
}

async function bench(args, client, file) {
  const available = Array.from({ length: threads }, () => new Worker(new URL(import.meta.url)))
  const workers = [...available]
  const waiting = []
  function pump() {
    if (!available.length || !waiting.length) return
    const worker = available.pop()
    const { url, res } = waiting.shift()
    worker.once("message", (body) => {
      res.writeHead(200, { "Content-Type": "application/geo+json" }).end(body)
      available.push(worker)
      pump()
    })
    worker.postMessage(url)
  }
  const server = createServer((req, res) => {
    if (req.method !== "GET" || !/^\/(api|reverse)\?/.test(req.url)) return res.writeHead(400).end()
    waiting.push({ url: req.url, res })
    pump()
  })
  const fd = openSync(file, "w")
  try {
    await Promise.all(workers.map((w) => once(w, "message")))
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const base = "http://127.0.0.1:" + server.address().port
    const child = spawn(client, ["cap", base, ...args], {
      cwd: source,
      stdio: ["ignore", fd, "pipe"],
      env: { ...process.env, GOMAXPROCS: "4" },
    })
    let log = ""
    child.stderr.on("data", (chunk) => (log += chunk))
    const [code] = await once(child, "close")
    assert.equal(code, 0, log)
    return { log, maxRSSKiB: process.resourceUsage().maxRSS }
  } finally {
    closeSync(fd)
    server.close()
    await Promise.all(workers.map((w) => w.terminate()))
  }
}

function lines(file) {
  return readFileSync(file, "utf8").trimEnd().split("\n").map(JSON.parse)
}

function compare(rows, mode, commit) {
  const reverse = mode === "houses"
  const pool = lines(join(source, "inputs", reverse ? "reverse.jsonl" : "queries.jsonl"))
  const model = lines(join(root, "rivals/geocodelm", reverse ? "reverse.jsonl" : "forward.jsonl"))
  assert.equal(rows.length, model.length)
  const expected = new Map(model.map(({ id, hits }) => [id, hits.map((h) => [h.lon, h.lat, h.number ?? ""])]))
  let hits = 0
  for (const { Query, Hits } of rows) {
    const { id, index } = pool[Query]
    const key = hash([commit, id, index].join(":"))
    const wire = (Hits ?? []).map((h) => h.slice(3, 6))
    assert.deepEqual(wire, expected.get(key), key)
    hits += wire.length
    expected.delete(key)
  }
  assert.equal(expected.size, 0)
  return hits
}

function fingerprint() {
  const report = json(join(root, "rivals/scores.json"))
  const identity = serviceIdentity(atlas, towns)
  const timing = json(join(root, "rivals/geocodelm/timing.json"))
  for (const key in identity) assert.equal(timing[key], identity[key])
  const outputs = {}
  for (const direction of ["forward", "reverse"]) {
    const actual = fileHash(join(root, "rivals/geocodelm", direction + ".jsonl"))
    assert.equal(actual, timing[direction].outputSHA256)
    assert.equal(actual, report.model_sha256[direction])
    outputs[direction] = actual
  }
  for (const path of ["inputs/queries.jsonl", "inputs/reverse.jsonl", "code/load_v3.go"])
    assert.equal(fileHash(join(source, path)), report.sha256["world-20261230/" + path])
  const clientSHA256 = fileHash(join(source, "code/load_v3.go"))
  assert.equal(clientSHA256, "29a5cca2b57783a31c14c658e727062e6af1ffb681df1b08d5552602c3fc8c04")
  return {
    ...identity,
    outputs,
    clientSHA256,
    commit: report.commit,
    adapterSHA256: hash(readFileSync(new URL(import.meta.url))),
  }
}

function options([mode, rate]) {
  const fixed = mode === "quality" || mode === "houses"
  if (!fixed && !["peak16", "sustained"].includes(mode))
    throw Error("Use quality, houses, peak16 or sustained RATE")
  const args = [mode, "701"]
  if (mode === "sustained") {
    assert(Number.isSafeInteger(+rate) && +rate > 0 && +rate <= 5000)
    args.push(rate, "180")
  }
  const name = join(output, mode + (mode === "sustained" ? "-" + rate : ""))
  return { args, name, mode, fixed }
}

function summarize({ args, name, mode, fixed }, identity, stats) {
  const open = mode === "sustained" || mode === "houses"
  const all = lines(name + ".jsonl")
  const rows = all.filter((r) => r.Phase !== "warmup")
  const warmup = all.length - rows.length
  assert.equal(warmup, mode === "quality" ? 0 : mode === "houses" ? 200 : 500)
  const phase = stats.log.trimEnd().split("\n").at(-1)
  const elapsed = Number(phase.match(/elapsed_ns (\d+)/)[1]) / 1e9
  assert.equal(rows.length, Number(phase.match(/requests (\d+)/)[1]))
  const expected = mode === "houses" ? "reverse" : mode
  assert(rows.every((r) => r.Phase === expected))
  assert.equal(new Set(all.map((r) => r.ID)).size, all.length)
  assert(all.every((r) => Number.isInteger(r.ID) && r.ID >= 0 && r.ID < all.length))
  if (fixed) assert.equal(rows.length, mode === "houses" ? 6000 : 12000)
  if (mode === "sustained") assert.equal(rows.length, Number(args[2]) * 180)
  if (mode === "peak16") assert(elapsed >= 30)
  const failed = (r) => r.Status !== 200 || r.Error || r.Incomplete
  const durations = rows
    .map((r) => (failed(r) ? (open ? 2000 : 10000) : (r.Done - r.Due) / 1e6))
    .sort((a, b) => a - b)
  const q = (p) => durations[Math.ceil(p * rows.length) - 1]
  const errors = rows.filter(failed).length
  const clientPass =
    mode === "peak16"
      ? rows.length > 0 && errors * 100 < 5 * rows.length
      : open
        ? (rows.length - errors) * 100 >= 95 * rows.length && q(0.99) <= 1500
        : !errors
  assert.equal(clientPass, phase.endsWith("pass true"))
  return {
    ...identity,
    ...stats,
    args,
    threads,
    clientPass,
    sha256: fileHash(name + ".jsonl"),
    elapsed,
    warmup,
    warmupErrors: all.filter((r) => r.Phase === "warmup" && failed(r)).length,
    requests: rows.length,
    errors,
    dropped: rows.filter((r) => !r.Sent).length,
    perSecond: (rows.length - errors) / elapsed,
    p50MS: q(0.5),
    p95MS: q(0.95),
    p99MS: q(0.99),
    matchingHits: fixed && !errors ? compare(rows, mode, identity.commit) : null,
  }
}

export function checkHTTP() {
  const identity = fingerprint()
  const results = {}
  for (const input of [["quality"], ["houses"], ["peak16"], ["sustained", "200"]]) {
    const trial = options(input)
    const saved = json(trial.name + ".json")
    const { log, maxRSSKiB, node, cpu, go } = saved
    assert(maxRSSKiB > 0 && node && cpu && go)
    const result = summarize(trial, identity, { log, maxRSSKiB, node, cpu, go })
    assert.deepEqual(result, saved)
    if (trial.fixed) assert.equal(result.errors + result.warmupErrors, 0)
    results[trial.mode] = result
  }
  return results
}

async function main(argv) {
  const trial = options(argv)
  const { name, args } = trial
  const client = join(output, "load")
  const identity = fingerprint()
  mkdirSync(output, { recursive: true })
  execFileSync("go", ["build", "-o", client, "code/load_v3.go"], { cwd: source })
  const stats = await bench(args, client, name + ".jsonl")
  const summary = summarize(trial, identity, {
    ...stats,
    node: process.version,
    cpu: cpus()[0].model,
    go: execFileSync("go", ["version"], { encoding: "utf8" }).trim(),
  })
  console.log(summary)
  save(name + ".json", summary)
  if (!summary.clientPass || summary.errors || summary.warmupErrors) process.exitCode = 1
}

if (import.meta.main) {
  if (!isMainThread) serve()
  else await main(process.argv.slice(2))
}
