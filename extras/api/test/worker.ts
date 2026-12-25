// node extras/api/test/worker.ts <joined dist>...   What a Worker holds after each sort of call, counted against its limit of 128 MB.
//
// Counted as in bench/runtime/measure.ts: the JavaScript heap, every buffer and all WebAssembly memory, after a forced collection.
// The files a Worker has imported stay in memory, so they're part of it.
import { spawn } from "node:child_process"
import { cpSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const CALLS: [string, string, ...unknown[]][] = [
  ["a name", "geocode", "San Fransisco CA"], ["a postcode", "geocode", "10115 Berlin"], ["a typed position", "geocode", "48.8566, 2.3522"],
  ["with a country", "geocode", "London", { country: "CA" }], ["places in a text", "places", "We flew from Oslo to Lima. 昨日、大阪に着きました。"], ["reverseGeocode", "reverseGeocode", 48.8584, 2.2945],
]
for (const dist of process.argv.slice(2)) {
  const home = mkdtempSync("/tmp/worker-")
  cpSync(dist, join(home, "package"), { recursive: true, dereference: true })
  writeFileSync(join(home, "main.js"), `const memories = new Set(), instantiate = WebAssembly.instantiate
WebAssembly.instantiate = async (...given) => { const made = await instantiate(...given); for (const x of Object.values((made.instance ?? made).exports)) if (x instanceof WebAssembly.Memory) memories.add(x); return made }
const Instance = WebAssembly.Instance
WebAssembly.Instance = function (...given) { const made = new Instance(...given); for (const x of Object.values(made.exports)) if (x instanceof WebAssembly.Memory) memories.add(x); return made }
export default { async fetch(request) {
  const [name, ...given] = await request.json()
  if (name === "wasm") return Response.json([...memories].reduce((sum, m) => sum + m.buffer.byteLength, 0))
  const g = await import("./package/worker.js")
  if (name === "has") return Response.json(Object.keys(g))
  return Response.json(await g[name](...given))
} }`)
  const files = readdirSync(home, { recursive: true }).map(String).filter((f) => /\.(js|bin|wasm)$/.test(f) && f !== "package/index.js")
  writeFileSync(join(home, "c.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8791", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [${["main.js", ...files.filter((f) => f !== "main.js")].map((f) => `(name = "${f}", ${f.endsWith(".js") ? "esModule" : f.endsWith(".wasm") ? "wasm" : "data"} = embed "${f}")`).join(", ")}]);`)
  const server = spawn("workerd", ["serve", "--inspector-addr=127.0.0.1:9229", join(home, "c.capnp")], { stdio: ["ignore", "ignore", "inherit"] })
  const call = async (...given: unknown[]) => {
    const response = await fetch("http://127.0.0.1:8791/", { method: "POST", body: JSON.stringify(given) })
    if (!response.ok) throw new Error(await response.text())
    return response.json()
  }
  while (!(await call("wasm").then(() => true, () => false))) await sleep(50)
  const socket = new WebSocket("ws://127.0.0.1:9229/main")
  await new Promise((ready) => (socket.onopen = ready))
  const waiting = new Map<number, (result: any) => void>()
  socket.onmessage = ({ data }) => { const { id, result } = JSON.parse(data); waiting.get(id)?.(result) }
  let id = 0
  // The runtime only gets to a collection when a request wakes it.
  const send = async (method: string) => {
    let result: any
    waiting.set(++id, (r) => (result = r ?? {}))
    socket.send(JSON.stringify({ id, method }))
    while (!result) { await sleep(5); await call("wasm") }
    return result
  }
  const held = async () => {
    for (let i = 0; i < 3; i++) await send("HeapProfiler.collectGarbage")
    const [{ usedSize, backingStorageSize }, wasm] = [await send("Runtime.getHeapUsage"), await call("wasm")]
    return [usedSize, backingStorageSize, wasm, usedSize + backingStorageSize + wasm].map((b) => (b / 1e6).toFixed(0).padStart(5))
  }
  const has = await call("has")
  console.log(`${dist}\n  ${"MB held after".padEnd(20)} heap buffers wasm total`)
  console.log(`  ${"nothing".padEnd(20)}${(await held()).join(" ")}`)
  for (const [label, name, ...given] of CALLS) if (has.includes(name)) {
    await call(name, ...given)
    console.log(`  ${label.padEnd(20)}${(await held()).join(" ")}`)
  }
  socket.close()
  await new Promise((gone) => (server.on("exit", gone), server.kill("SIGKILL")))
}
