// node packs/join/build/memory.ts [built package] : what a Worker holds, counted against its limit of 128 MB. Fetched files come from a disk binding.
//
// Counted as in extras/api/test/worker.ts: the JavaScript heap, every buffer and all WebAssembly memory, after a forced collection. "peak" is the
// most seen between searches without forcing one.
import { spawn } from "node:child_process"
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const dist = process.argv[2] ?? "packs/join/dist"
const home = mkdtempSync("/tmp/worker-")
cpSync(dist, join(home, "package"), { recursive: true, dereference: true })
writeFileSync(join(home, "main.js"), `const memories = new Set(), note = (made) => { for (const x of Object.values((made.instance ?? made).exports)) if (x instanceof WebAssembly.Memory) memories.add(new WeakRef(x)); return made }
const { instantiate, Instance } = WebAssembly
WebAssembly.instantiate = async (...given) => note(await instantiate(...given))
WebAssembly.Instance = function (...given) { return note(new Instance(...given)) }
export default { async fetch(request) {
  const [name, ...given] = await request.json()
  if (name === "wasm") return Response.json([...memories].reduce((sum, m) => sum + (m.deref()?.buffer.byteLength ?? 0), 0))
  const g = await import("./package/worker.js")
  return Response.json(await g[name](...given))
} }`)
const wasm = readdirSync(join(home, "package/files/wasm")).map((f) => `package/files/wasm/${f}`)
writeFileSync(join(home, "c.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "files", disk = "${home}/package/files")], sockets = [(name = "http", address = "127.0.0.1:8791", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", bindings = [(name = "GEOCODELM", service = "files")], modules = [${["main.js", "package/worker.js", "package/world.js", "package/reverse.js"].map((f) => `(name = "${f}", esModule = embed "${f}")`).join(", ")}, ${wasm.map((f) => `(name = "${f}", wasm = embed "${f}")`).join(", ")}]);`)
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
const usage = async () => { const [{ usedSize, backingStorageSize }, wasm] = [await send("Runtime.getHeapUsage"), await call("wasm")]; return [usedSize, backingStorageSize, wasm, usedSize + backingStorageSize + wasm] }
const report = async (label: string, peak: number) => {
  for (let i = 0; i < 3; i++) await send("HeapProfiler.collectGarbage")
  console.log(label.padEnd(56), (await usage()).map((b) => (b / 1e6).toFixed(0).padStart(6)).join(" "), peak ? (peak / 1e6).toFixed(0).padStart(6) : "")
}
const searches: { query: string; country: string }[] = readFileSync("data/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.set !== "blanks")
const mix = searches.filter((_, i) => i % 211 === 0)
const STEPS: [string, [string, string?][]][] = [
  ["the router and France", [["Toulouse"]]],
  ["the world package as well", [["Florenz"]]],
  ["the USA, country given", [["Springfield, Illinois", "US"]]],
  ["ten countries, given: US GB CA AU DE FR ES IT NL BR", "GB CA AU DE FR ES IT NL BR".split(" ").map((c) => ["San José", c])],
  ["then the ten largest: US CN IN FR DE MX RU ID IR PK", "US CN IN FR DE MX RU ID IR PK".split(" ").map((c) => ["San José", c])],
  [`then ${mix.length} searches from everywhere, country not given`, mix.map((r) => [r.query])],
]
console.log("".padEnd(56), "  heap buffers wasm total   peak  (MB)")
await report("nothing", 0)
for (const [label, asks] of STEPS) {
  let peak = 0
  for (const [text, country] of asks) { await call("geocode", text, country ? { country } : {}); peak = Math.max(peak, (await usage())[3]) }
  await report(label, peak)
}
await call("reverseGeocode", 48.8584, 2.2945)
await report("and reverseGeocode()", (await usage())[3])
socket.close()
server.kill("SIGKILL")
