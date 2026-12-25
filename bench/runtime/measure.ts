// node bench/runtime/measure.ts <package folder>... [runs=5] [queries=1000] [in=workerd,chromium]
//
// Opens each package in a fresh process of Cloudflare's runtime and of Chromium, several times, and prints a table: time to
// open, first query, later queries, memory, and points a second for label(). Run it on a machine that does nothing else:
//
//     cloud/run cpu=4 memory=8 minutes=10 note=runtime -- 'node bench/runtime/measure.ts reverse/table/5mb'
//
// Memory is what the package adds to a process that has only loaded the runtime. "Peak" is resident memory while opening, polled
// every few milliseconds, and "peak, asking" the same during the queries. "Held" is the JavaScript heap plus every buffer and all
// WebAssembly memory after a forced collection, which is the nearest thing to what the 128 MB limit of Workers counts. A Worker
// can never let go of the files it imports, so they're part of it there.
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { cpus, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { brotliCompressSync } from "node:zlib"
import { cases, isHeld } from "../cases.ts"

type Query = string | [lat: number, lng: number]
type Heap = { usedSize: number; backingStorageSize: number; embedderHeapUsedSize?: number }
/** One runtime with one package loaded and nothing opened yet. */
type Host = { call: (name: string, ...args: unknown[]) => Promise<any>; send: (method: string) => Promise<any>; pids: () => number[]; close: () => unknown }

const args = process.argv.slice(2)
const option = (name: string, otherwise: string) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const folders = args.filter((a) => !a.includes("="))
const runs = +option("runs", "5")
const limit = +option("queries", "1000")
if (!folders.length) {
  console.error("usage: node bench/runtime/measure.ts <package folder>... [runs=5] [queries=1000] [in=workerd,chromium]")
  process.exit(2)
}

const guest = readFileSync(new URL("guest.js", import.meta.url), "utf8")
const rows = (file: string) => readFileSync(new URL(`../../data/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
/** Every nth, so that a sample keeps the mix of the whole. */
const thin = <T>(all: T[], count: number) => (all.length <= count ? all : Array.from({ length: count }, (_, i) => all[Math.floor((i * all.length) / count)]))
/** Forward: real searches of the tuning half and as many made-up messy ones. Reverse: points where people live. */
function queriesFor(direction: string): Query[] {
  if (direction === "reverse") return thin(rows("reverse/dev.jsonl").filter((r) => r.sample === "people"), limit).map((r) => [r.lat, r.lng])
  const real = cases.filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => c.query)
  const some = thin(real, limit / 2)
  const messy = thin(rows("bench/messy.jsonl"), limit - some.length).map((r) => r.query as string)
  return messy.flatMap((q, i) => (i < some.length ? [q, some[i]] : [q]))
}

const resident = (pids: number[]) =>
  pids.reduce((sum, pid) => {
    try {
      return sum + +/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1] / 1000
    } catch {
      return sum // it has just ended
    }
  }, 0)
/** Runs something and returns its result with the most resident memory seen meanwhile. */
async function watched<T>(pids: () => number[], work: Promise<T>) {
  let done = false
  let peak = 0
  const all = pids()
  const ended = work.finally(() => (done = true))
  while (!done) {
    peak = Math.max(peak, resident(all))
    await sleep(3)
  }
  return { result: await ended, peak: Math.max(peak, resident(all)) }
}
const children = (type: string) =>
  readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(type)
    } catch {
      return false
    }
  }).map(Number)

async function workerd(dist: string): Promise<Host> {
  const home = mkdtempSync(join(tmpdir(), "worker-"))
  const files = readdirSync(dist).filter((f) => f !== "index.js")
  writeFileSync(join(home, "guest.js"), guest)
  // Loaded on request, to see what memory the runtime takes by itself.
  writeFileSync(join(home, "main.js"), `import * as guest from "./guest.js"
let files
const calls = {
  ...guest,
  async load() { files = {}; ${files.map((f) => `files["${f}"] = (await import("./${f}")).default`).join("; ")} },
  open: () => guest.open(files, () => import("./index.js")),
}
export default { async fetch(request) { const [name, args] = await request.json(); return Response.json((await calls[name](...args)) ?? null) } }`)
  const module = (name: string, kind: string, path: string) => `(name = "${name}", ${kind} = embed "${path}")`
  for (const f of ["index.js", ...files]) execFileSync("cp", [join(dist, f), home])
  writeFileSync(join(home, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8791", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [${[
    module("main.js", "esModule", "main.js"), module("guest.js", "esModule", "guest.js"), module("index.js", "esModule", "index.js"),
    ...files.map((f) => module(f, f.endsWith(".wasm") ? "wasm" : "data", f)),
  ].join(", ")}]);`)
  const server = spawn("workerd", ["serve", "--inspector-addr=127.0.0.1:9229", join(home, "config.capnp")], { stdio: ["ignore", "ignore", "inherit"] })
  const call = async (name: string, ...args: unknown[]) => {
    const response = await fetch("http://127.0.0.1:8791/", { method: "POST", body: JSON.stringify([name, args]) })
    if (!response.ok) throw Error(`${name}: ${await response.text()}`)
    return response.json()
  }
  for (let tries = 0; ; tries++) {
    try {
      await call("calibrate")
      break
    } catch (error) {
      if (tries > 200) throw error
      await sleep(25)
    }
  }
  const socket = new WebSocket("ws://127.0.0.1:9229/main")
  await new Promise((ready, failed) => ((socket.onopen = ready), (socket.onerror = failed)))
  const waiting = new Map<number, (result: any) => void>()
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data)
    waiting.get(id)?.(error ? Promise.reject(Error(error.message)) : result)
  }
  let id = 0
  const ask = (method: string) => new Promise<any>((done) => (waiting.set(++id, done), socket.send(JSON.stringify({ id, method }))))
  // The runtime only gets to a collection when it's woken by a request.
  const send = async (method: string) => {
    let done = false
    const answer = ask(method).finally(() => (done = true))
    for (await sleep(5); !done; await sleep(5)) await call("wasm")
    return answer
  }
  return { call, send, pids: () => [server.pid!], close: () => new Promise((gone) => (server.on("exit", gone), socket.close(), server.kill("SIGKILL"))) }
}

const require = createRequire("/usr/local/lib/node_modules/")
let browserVersion = ""
async function chromium(dist: string): Promise<Host> {
  const types: Record<string, string> = { js: "text/javascript", wasm: "application/wasm", html: "text/html" }
  const server = createServer(({ url }, response) => {
    const name = url!.slice(1) || "page.html"
    const body = name === "page.html" ? "<!doctype html>" : name === "guest.js" ? guest : readFileSync(join(dist, name))
    // These two headers give the page a fine clock.
    response.writeHead(200, { "content-type": types[name.split(".").at(-1)!] ?? "application/octet-stream", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }).end(body)
  }).listen(8792)
  const browser = await require("playwright").chromium.launch({ args: ["--no-sandbox"] })
  browserVersion = browser.version()
  const page = await browser.newPage()
  await page.goto("http://127.0.0.1:8792/")
  const files = readdirSync(dist).filter((f) => f !== "index.js")
  const call = (name: string, ...args: unknown[]) =>
    page.evaluate(async ([name, args, files]: [string, unknown[], string[]]) => {
      const here = globalThis as any
      const guest = await import("/guest.js" as string)
      if (name === "load") return void (here.files = Object.fromEntries(await Promise.all(files.map(async (f) => [f, await (await fetch(f)).arrayBuffer()]))))
      if (name !== "open") return guest[name](...args)
      const loaded = here.files
      delete here.files
      return guest.open(loaded, () => import("/index.js" as string))
    }, [name, args, files])
  const session = await page.context().newCDPSession(page)
  return { call, send: (method) => session.send(method), pids: () => children("--type=renderer"), close: async () => (await browser.close(), server.close()) }
}

const megabytes = ({ usedSize, backingStorageSize, embedderHeapUsedSize = 0 }: Heap) => (usedSize + backingStorageSize + embedderHeapUsedSize) / 1e6
async function held(host: Host) {
  for (let i = 0; i < 3; i++) await host.send("HeapProfiler.collectGarbage")
  return megabytes(await host.send("Runtime.getHeapUsage")) + (await host.call("wasm")) / 1e6
}
const sorted = (values: number[]) => [...values].sort((a, b) => a - b)
const at = (values: number[], q: number) => sorted(values)[Math.floor((values.length - 1) * q)]
const round = (value: number) => (value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value >= 1 ? value.toFixed(2) : value.toFixed(3))

async function measure(folder: string, start: (dist: string) => Promise<Host>) {
  const dist = resolve(folder, "dist")
  const queries = queriesFor(folder.includes("reverse") ? "reverse" : "forward")
  const opens: number[] = []
  const firsts: number[] = []
  const peaks: number[] = []
  const paces: number[] = []
  let late: Record<string, unknown> = {}
  for (let run = 0; run < runs; run++) {
    const host = await start(dist)
    try {
      await host.call("calibrate")
      paces.push(await host.call("pace"))
      const idle = resident(host.pids())
      await host.call("load")
      const opened = await watched(host.pids, host.call("open"))
      opens.push(opened.result)
      peaks.push(opened.peak - idle)
      // A different one each time, so one odd query can't set the figure.
      firsts.push((await host.call("times", [queries[(run * 97) % queries.length]]))[0])
      if (run < runs - 1) continue
      const settled = await held(host)
      const asked = await watched(host.pids, host.call("times", queries))
      const after = await held(host)
      late = { p50: round(at(asked.result, 0.5)), p95: round(at(asked.result, 0.95)), max: round(at(asked.result, 1)), "held MB": round(settled), "held after": round(after), "peak asking": round(asked.peak - idle) }
      if (folder.includes("reverse")) {
        const [world, again] = await host.call("paint", [-85, -180, 85, 180], 1440, 680)
        const [near, nearAgain] = await host.call("paint", [42, -5, 51, 9], 1000, 1000)
        Object.assign(late, { "world k/s": `${Math.round(world / 1000)}, ${Math.round(again / 1000)}`, "France k/s": `${Math.round(near / 1000)}, ${Math.round(nearAgain / 1000)}`, "held painted": round(await held(host)) })
      }
    } finally {
      await host.close()
    }
  }
  return { "open ms": round(at(opens, 0.5)), "open range": `${round(at(opens, 0))}-${round(at(opens, 1))}`, "first ms": round(at(firsts, 0.5)), "first max": round(at(firsts, 1)), "peak MB": round(at(peaks, 1)), ...late, "pace ms": round(at(paces, 0.5)) }
}

const [{ model, speed }] = cpus()
const info = execFileSync("sh", ["-c", "grep -m1 'cpu family' /proc/cpuinfo; grep -m1 'model' /proc/cpuinfo; grep -m1 MHz /proc/cpuinfo; cat /sys/fs/cgroup/cpu/cpu.cfs_quota_us 2>/dev/null; true"]).toString().replace(/\s+/g, " ")
console.log(`machine: ${model} ${speed} MHz, ${info}, Node ${process.version}, ${execFileSync("workerd", ["--version"]).toString().trim()}`)
const hosts = { workerd, chromium }
const table: Record<string, unknown>[] = []
for (const folder of folders) {
  const dist = resolve(folder, "dist")
  const bytes = readdirSync(dist).map((f) => readFileSync(join(dist, f)))
  const raw = bytes.reduce((sum, b) => sum + b.length, 0)
  const packed = bytes.reduce((sum, b) => sum + Math.min(b.length, brotliCompressSync(b).length), 0)
  for (const name of option("in", "workerd,chromium").split(",") as (keyof typeof hosts)[]) {
    const row = { package: folder, in: name, KB: Math.round(packed / 1000), "raw KB": Math.round(raw / 1000), ...(await measure(folder, hosts[name])) }
    table.push(row)
    console.log(JSON.stringify(row))
  }
}
if (browserVersion) console.log(`Chromium ${browserVersion}`)
console.table(table)
process.exit(0)
