// node bench/runtime/measure-local.ts [dist-dir] [--only=node,workerd,chromium]
import { spawn, execFileSync } from "node:child_process"
import { once } from "node:events"
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { homedir, tmpdir } from "node:os"
import { join, resolve, sep } from "node:path"
import { createInterface } from "node:readline"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual, parseArgs } from "node:util"

const { positionals, values } = parseArgs({ allowPositionals: true, options: { only: { type: "string" } } })
const engines = (values.only ?? "node,workerd,chromium").split(",")
if (positionals.length > 1 || engines.some(e => !["node", "workerd", "chromium"].includes(e))) {
  console.error("usage: node bench/runtime/measure-local.ts [dist-dir] [--only=node,workerd,chromium]")
  process.exit(2)
}
const dist = resolve(positionals[0] ?? join(import.meta.dirname, "../../packs/join/dist"))
const entry = pathToFileURL(join(dist, "index.js")).href
const cold = [
  ["geocode", "Springfield, Illinois", { country: "US" }],
  ["geocode", "Toulouse"],
  ["reverseGeocode", 35.68, 139.76],
  ["suggest", "san fr"],
]
const mb = (bytes) => (bytes / 1e6).toFixed(1)
const ms = (start) => (performance.now() - start).toFixed(3)
const batch = "reverseGeocodeBatch"

function workload() {
  const rows = readFileSync(join(import.meta.dirname, "../../data/world/lookups-tuning.jsonl"), "utf8")
    .trim().split("\n").map(line => JSON.parse(line))
  const unique = [...new Map(rows.map(r => [r.query, r])).values()]
  const sample = (n) => Array.from({ length: n }, (_, i) => unique[Math.floor(i * unique.length / n)])
  const mix = sample(200)
  const countries = new Set(mix.map(r => r.country)).size
  const towns = unique.filter(r => r.country === "US" && r.kind === "town").slice(0, 200).map(r => r.query)
  if (countries < 30 || towns.length < 200) throw Error("Insufficient tuning coverage")
  console.log(`Worldwide: 200 unscoped lookups, ${countries} countries (lookups-tuning)`)
  return { towns, mix: mix.map(r => r.query), points: sample(500).map(({ lat, lng }) => ({ lat, lng })) }
}

// Fresh processes isolate each first call and keep fixture parsing out of the measured heap.
async function nodeChild(mode) {
  const sdk = await import(entry)
  if (mode !== "warm") {
    const [method, ...args] = cold[Number(mode)]
    const label = `cold ${method} ${args[0]}`
    if (!sdk[method]) return console.log(label, "unavailable")
    const start = performance.now()
    const result = await sdk[method](...args)
    console.log(label, ms(start), "ms", result == null ? "(null)" : "")
    return
  }
  const { towns, mix, points } = JSON.parse(readFileSync(0, "utf8"))
  async function time(name, n, call) {
    if (!sdk[name]) return console.log(name, "unavailable")
    for (let i = 0; i < n; i++) await call(i)
    const times = []
    for (let i = 0; i < n; i++) {
      const start = performance.now()
      await call(i)
      times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    const quantile = (q) => times[Math.ceil(n * q) - 1].toFixed(3)
    console.log(`warm ${name} × ${n}${name === batch ? " batches of 500" : ""}: p50 ${quantile(.5)} / p95 ${quantile(.95)} ms`)
  }
  const us = { country: "US" }
  await time("geocode", 200, i => sdk.geocode(towns[i], us))
  await time("suggest", 200, i => sdk.suggest([...towns[i]].slice(0, 4).join(""), us))
  await time("reverseGeocode", 500, i => sdk.reverseGeocode(points[i].lat, points[i].lng))
  await time(batch, 20, async () => {
    const answers = await sdk[batch](points)
    if (answers.length !== points.length) throw Error("Wrong batch length")
  })
  const memory = () => {
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage()
    return [rss, heapUsed, arrayBuffers]
  }
  const peak = memory()
  for (const query of mix) {
    await sdk.geocode(query)
    memory().forEach((value, i) => peak[i] = Math.max(value, peak[i]))
  }
  global.gc()
  global.gc()
  console.log("Node mixed MB (RSS / heap used / ArrayBuffers), sampled peak", peak.map(mb).join(" / "),
    "retained after GC", memory().map(mb).join(" / "), "process max RSS", mb(process.resourceUsage().maxRSS * 1024))
}

const cache = join(homedir(), ".bun/install/cache")
const latest = (pattern) => globSync(pattern).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
function workerdPath() {
  return process.env.PATH?.split(":").map(dir => resolve(dir, "workerd")).find(p => existsSync(p))
    ?? latest(join(cache, "@cloudflare/workerd-darwin-arm64@*/bin/workerd"))[0]
}

async function worker({ mix, points }) {
  const binary = workerdPath()
  if (!binary) return console.log("workerd skipped, put workerd on PATH or restore the Bun ARM64 cache")
  console.log("workerd", binary)
  const home = mkdtempSync(join(tmpdir(), "geocodelm-"))
  try {
    symlinkSync(dist, join(home, "pkg"))
    writeFileSync(join(home, "main.js"), `import * as sdk from "./pkg/worker.js"
export default { async fetch(request) {
  const [method, ...args] = await request.json()
  if (method === "methods") return Response.json(Object.keys(sdk))
  return Response.json(await sdk[method](...args))
} }`)
    const modules = ["main.js", ...["*.js", "files/wasm/*.wasm"].flatMap(pattern =>
      globSync(pattern, { cwd: dist }).filter(p => p !== "index.js").map(p => "pkg/" + p))]
    writeFileSync(join(home, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main),
  (name = "files", disk = ${JSON.stringify(join(dist, "files"))})],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01",
  bindings = [(name = "GEOCODELM", service = "files")],
  modules = [${modules.map(f => `(name = "${f}", ${f.endsWith(".wasm") ? "wasm" : "esModule"} = embed "${f}")`).join(", ")}]);`)
    // exec preserves the PID. Stop only workerd so time can report the kernel high-water mark.
    const mac = process.platform === "darwin"
    const proc = spawn("/usr/bin/time", [mac ? "-l" : "-v", "/bin/sh", "-c", 'echo $$; exec "$@"',
      "bench", binary, "serve", "--control-fd=1", "config.capnp"], { cwd: home, stdio: ["ignore", "pipe", "pipe"] })
    const closed = once(proc, "close")
    let stderr = ""
    proc.stderr.on("data", chunk => stderr += chunk)
    let pid = 0
    const stop = () => {
      if (pid && proc.exitCode === null) {
        try { process.kill(pid, "SIGTERM") } catch {}
      }
    }
    process.on("exit", stop)
    try {
      const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
      pid = Number((await lines.next()).value)
      const line = (await lines.next()).value
      if (!line) throw Error("workerd startup failed: " + stderr)
      const { port } = JSON.parse(line)
      const call = async (...args) => {
        const response = await fetch(`http://127.0.0.1:${port}/`, {
          method: "POST", body: JSON.stringify(args), signal: AbortSignal.timeout(30000),
        })
        if (!response.ok) throw Error(`workerd ${args[0]}: ${response.status} ${await response.text()} ${stderr}`)
        return response.json()
      }
      const methods = await call("methods")
      const rss = (stage) => console.log("workerd RSS", stage,
        mb(Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)])) * 1024), "MB")
      // Repeat the country pressure from packs/join/build/memory.ts before the unscoped mix.
      const sdk = await import(entry)
      async function prime(...args) {
        await call("geocode", ...args)
        await sdk.geocode(...args)
      }
      await prime("Toulouse")
      await prime("Florenz")
      await prime(...cold[0].slice(1))
      for (const country of "GB CA AU DE FR ES IT NL BR US CN IN FR DE MX RU ID IR PK".split(" "))
        await prime("San José", { country })
      rss("after country-given")
      let same = 0, answered = 0
      for (const [i, query] of mix.entries()) {
        const result = await call("geocode", query)
        if (i < 50) {
          if (result) answered++
          const expected = JSON.parse(JSON.stringify(await sdk.geocode(query)))
          if (isDeepStrictEqual(result, expected)) same++
          else {
            const fields = new Set([...Object.keys(expected ?? {}), ...Object.keys(result ?? {})])
            console.log(`Parity case ${i + 1} differs in`, [...fields].filter(k => !isDeepStrictEqual(result?.[k], expected?.[k])).join(", "))
          }
        }
      }
      rss("after worldwide")
      console.log(`Node/workerd parity ${same}/50 (${answered} answered)`)
      if (same !== 50) process.exitCode = 1
      await call(...cold[2])
      if (methods.includes(batch)) {
        if ((await call(batch, points)).length !== 500) throw Error("Wrong workerd batch length")
      } else console.log(batch, "unavailable")
      if (methods.includes("suggest")) await call(...cold[3])
      else console.log("suggest unavailable")
      rss("after reverse and available APIs")
    } finally {
      stop()
      await closed
      process.off("exit", stop)
    }
    const peak = mac ? stderr.match(/(\d+)\s+maximum resident set size/i) : stderr.match(/Maximum resident set size \(kbytes\):\s*(\d+)/)
    if (!peak) throw Error("Missing workerd peak RSS: " + stderr)
    const bytes = Number(peak[1]) * (mac ? 1 : 1024)
    console.log(`workerd peak RSS ${mb(bytes)} MB (${bytes <= 110e6 ? "within target" : bytes <= 128e6 ? "above target" : "above 128 MB"}). Target ≤110 MB, Workers limit 128 MB. RSS includes runtime overhead, unlike isolate memory.`)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

async function chromium() {
  const require = createRequire(import.meta.url)
  let browser
  for (const path of ["playwright", "playwright-core", ...latest(join(cache, "playwright-core@*"))]) {
    let engine
    try { engine = require(path).chromium } catch { continue }
    const executablePath = [engine.executablePath(), ...latest(join(homedir(),
      "Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell"))].find(p => existsSync(p))
    if (!executablePath) continue
    console.log("Chromium", executablePath, "via", require.resolve(path))
    browser = await engine.launch({ executablePath, headless: true })
    break
  }
  if (!browser) return console.log("Chromium skipped. Make playwright-core resolvable and restore the Chromium cache under ~/Library/Caches/ms-playwright.")
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname)
    if (path === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end('<link rel="icon" href="data:,">')
    const file = resolve(dist, "." + path)
    if (!file.startsWith(dist + sep) || !/\.(js|bin|wasm)$/.test(file) || !existsSync(file)) return res.writeHead(404).end()
    const body = readFileSync(file)
    res.writeHead(200, { "Content-Type": file.endsWith(".js") ? "text/javascript" : "application/octet-stream",
      "Cache-Control": "no-store", "Content-Length": body.length }).end(body)
  })
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    const session = await page.context().newCDPSession(page)
    await session.send("Network.enable")
    const requests = new Map()
    session.on("Network.responseReceived", ({ requestId, response }) => requests.set(requestId, { url: new URL(response.url).pathname }))
    session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
      if (requests.has(requestId)) requests.get(requestId).bytes = encodedDataLength
    })
    let first
    for (const phase of ["cold", "warm"]) {
      requests.clear()
      const result = await page.evaluate(async () => {
        const start = performance.now()
        const sdk = await import("/index.js")
        const place = await sdk.geocode("Toulouse")
        return { elapsed: performance.now() - start, place }
      })
      await page.waitForLoadState("networkidle")
      const files = [...requests.values()]
      const bytes = files.reduce((sum, file) => sum + file.bytes, 0)
      console.log(`Chromium ${phase} (including import) ${result.elapsed.toFixed(2)} ms, ${bytes} HTTP bytes`,
        files.map(f => `${f.url}=${f.bytes}`).join(" "))
      if (phase === "cold") {
        if (!result.place || !(bytes > 0)) throw Error("Missing cold answer or network data")
        first = result.place
      } else if (bytes !== 0 || !isDeepStrictEqual(first, result.place)) throw Error("Repeat transferred bytes or changed answer")
    }
  } finally {
    await browser.close()
    server.close()
  }
}

if (process.env.GEOCODELM_NODE_RUN) {
  await nodeChild(process.env.GEOCODELM_NODE_RUN)
} else {
  // A concurrent SDK build can swap the files behind a running process.
  const revision = () => ["index.js", "worker.js", "manifest.json"].map(name =>
    statSync(join(dist, name), { throwIfNoEntry: false })?.mtimeMs)
  const initial = revision()
  const work = engines.some(e => e !== "chromium") && workload()
  for (const engine of engines) {
    try {
      if (engine === "node") {
        console.log("Node", process.version, "cold after import, warm US towns and worldwide reverse")
        for (const mode of [...cold.keys(), "warm"]) {
          execFileSync(process.execPath, ["--expose-gc", import.meta.filename, dist], {
            env: { ...process.env, GEOCODELM_NODE_RUN: String(mode) }, input: JSON.stringify(work),
            stdio: ["pipe", "inherit", "inherit"],
          })
        }
      } else if (engine === "workerd") await worker(work)
      else await chromium()
    } catch (error) {
      console.error(engine, error)
      process.exitCode = 1
    }
    if (!isDeepStrictEqual(initial, revision())) {
      console.error("The dist changed during measurement. Discard this run and retry on a stable build.")
      process.exitCode = 1
      break
    }
  }
}
