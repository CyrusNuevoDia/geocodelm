// node evals/runtime/workerd-isolate-mem.ts [dist] [--node-only | --worker-only]
// --scenario=worldwide filters Worker runs. --world-service binds a separate WORLD Worker
// for SDK builds that explicitly send it ["forward", text]. It does not rewrite the SDK.
// Node profiles source packs. workerd runs the supplied built package verbatim, plus both standalone reverse bundles.
import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, globSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setImmediate, setTimeout as sleep } from "node:timers/promises"
import { openPack } from "../../models/countries/engine/index.ts"
import { openRouter } from "../../models/router/src/index.ts"
import { openCities } from "../../packages/forward/src/marks.ts"
import { openSuggestIndex } from "../../models/autocomplete/index.ts"
import { openIndex, openSights, openWords } from "../../models/landmarks/index.ts"

const dist = resolve(process.argv[2]?.startsWith("--") ? "dist" : process.argv[2] ?? "dist")
const service = process.argv.includes("--world-service")
const files = join(dist, "files")
const sizes = ["5mb", "2mb"]
const MB = (n: number) => (n / 1e6).toFixed(3)
const read = (path: string) => {
  const b = readFileSync(path)
  return b.byteLength === b.buffer.byteLength ? b.buffer : b.buffer.slice(b.byteOffset, b.byteOffset + b.length)
}

// V8's backingStorageSize includes ordinary ArrayBuffers, but excludes WASM pages.
// Keep weak references to memories, not their buffers (grow can replace the latter).
function trackWasm() {
  const seen = new WeakSet<WebAssembly.Memory>(), memories = new Set<WeakRef<WebAssembly.Memory>>()
  const note = (memory: WebAssembly.Memory) => {
    if (seen.has(memory)) return
    seen.add(memory)
    memories.add(new WeakRef(memory))
  }
  const { Instance, instantiate, Memory } = WebAssembly
  function record(instance: WebAssembly.Instance) {
    for (const value of Object.values(instance.exports)) if (value instanceof Memory) note(value)
  }
  WebAssembly.Memory = new Proxy(Memory, { construct(target, args) {
    const memory = Reflect.construct(target, args)
    note(memory)
    return memory
  } })
  WebAssembly.Instance = new Proxy(Instance, { construct(target, args) {
    const instance = Reflect.construct(target, args)
    record(instance)
    return instance
  } })
  WebAssembly.instantiate = new Proxy(instantiate, { async apply(target, receiver, args) {
    const made = await Reflect.apply(target, receiver, args)
    record(made instanceof Instance ? made : made.instance)
    return made
  } })
  return () => {
    let bytes = 0
    for (const ref of memories) {
      const memory = ref.deref()
      if (memory) bytes += memory.buffer.byteLength
      else memories.delete(ref)
    }
    return bytes
  }
}

const readers = { router: openRouter, cities: openCities, suggest: openSuggestIndex, index: openIndex, rare: openIndex, words: openWords }
const packs = ["US", "FR", "DE", "JP", "CN"]
const components = [...Object.keys(readers), ...packs, "US-sights", "world", ...sizes]
const exact = { US: "San Francisco", FR: "Paris", DE: "Berlin", JP: "東京都渋谷区", CN: "北京市" }
type Opened = { find?(text: string): unknown; reverse?(lat: number, lng: number): unknown; suggest?(prefix: string): unknown }
async function component(name: string) {
  const wasm = trackWasm()
  let paths: string[], open: (inputs: ArrayBuffer[]) => unknown
  if (name === "world" || sizes.includes(name)) {
    const dir = name === "world" ? resolve("models/world/ribbon-2mb/dist") : resolve("models/reverse", name, "dist")
    const engine = await import(join(dir, "index.js"))
    paths = readdirSync(dir).filter(f => /\.(bin|txt|json|wasm)$/.test(f)).map(f => join(dir, f))
    open = inputs => engine.create(Object.fromEntries(inputs.map((b, i) => [paths[i].slice(dir.length + 1), b])))
  } else {
    paths = [join(packs.includes(name) ? "models/countries/dist" : files, name + ".bin")]
    if (name === "US-sights") {
      const { keyOf } = openWords(read(join(files, "words.bin")))
      open = ([b]) => openSights(new Uint8Array(b), keyOf)
    } else {
      const reader = readers[name as keyof typeof readers] ?? openPack
      open = ([b]) => reader(b)
    }
  }
  const raw = paths.reduce((n, p) => n + statSync(p).size, 0)
  const usage = () => {
    const { heapUsed, external } = process.memoryUsage() // external already includes arrayBuffers
    const linear = wasm()
    return { heapUsed, external, linear, total: heapUsed + external + linear }
  }
  async function retained() {
    for (let i = 0; i < 3; i++) { await setImmediate(); global.gc!() }
    return usage()
  }
  // Keep inputs in a separate frame so a live local can't hide an engine retaining the download.
  async function load() {
    const inputs = paths.map(read)
    const start = performance.now()
    const result = await open(inputs) as Opened
    return { result, ms: performance.now() - start }
  }
  read(paths[0]) // Prime Node's file I/O pool before taking the baseline.
  const base = await retained()
  const { result, ms } = await load()
  const opened = usage()
  const held = await retained()
  const start = performance.now()
  if (packs.includes(name)) result.find!(exact[name as keyof typeof exact])
  if (sizes.includes(name)) result.reverse!(51.4, 103.7)
  const first = performance.now() - start
  const queried = await retained()
  if (packs.includes(name)) {
    result.find!("Springfeild Central")
    for (const q of ["san", "東京都", "94"]) result.suggest!(q)
  }
  const warm = usage()
  const kept = await retained()
  const times = [ms]
  for (let i = 0; i < 2; i++) {
    times.push((await load()).ms)
    await retained()
  }
  Reflect.ownKeys(result) // Keep the engine reachable across every collection.
  const delta = (n: number) => MB(n - base.total)
  console.log(name.padEnd(11), raw, times.sort((a, b) => a - b)[1].toFixed(3),
    MB(held.heapUsed - base.heapUsed), MB(held.external - base.external), MB(held.linear - base.linear),
    delta(held.total), delta(opened.total), delta(queried.total), delta(kept.total), delta(warm.total),
    packs.includes(name) || sizes.includes(name) ? first.toFixed(3) : "-")
}

async function port() {
  const server = createServer()
  await new Promise<void>((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok))
  const address = server.address()
  server.close()
  if (!address || typeof address === "string") throw new Error("No loopback port")
  return address.port
}

type Call = [string, ...unknown[]]
// Run the actual Wrangler output. Keep the input panel and test runner outside
// the isolate, as they would be for a real HTTP client.
const panel = process.argv.find(a => a.startsWith("--r2-panel="))?.slice(11)
function publicCalls(path: string): Call[] {
  const [addresses, points] = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line))
  if (addresses.length < 500 || points.length < 500) throw Error("Expected at least 500 addresses and GPS points")
  const calls: Call[] = []
  for (let i = 0; i < 500; i++) {
    calls.push(["geocode", addresses[i].q], ["reverseGeocode", points[i].lat, points[i].lon])
  }
  for (const q of ["10 Downing Street, London", "Paris", "Sydney", "10 downing street, london", "99999 Fake St, Sydney",
    "1600 Pennsylvania Avenue Northwest, Washington", "221B Baker Street, London", "123 Main Street", "Toronto, Ontario",
    "Rue Vasco de Gama E, SAINT-HERBLAIN", "75008 Paris"]) calls.push(["geocode", q])
  for (const [lat, lng] of [[0, 0], [51.5034937, -0.1276938], [66.5843812, 12.2256812], [-16.8, 180]]) {
    calls.push(["reverseGeocode", lat, lng])
  }
  return calls
}

function publicConfig(home: string, http: number) {
  const modules = ['(name="probe.js", esModule=embed "probe.js")']
  for (const name of readdirSync(dist).filter(name => name === "worker.js" || name.endsWith(".wasm"))) {
    copyFileSync(join(dist, name), join(home, name))
    modules.push(`(name="${name}", ${name.endsWith(".wasm") ? "wasm" : "esModule"}=embed "${name}")`)
  }
  writeFileSync(join(home, "probe.js"), `
import worker from "./worker.js"
const wasm = (${trackWasm.toString()})()
let count = 0, ranges = 0
const download = globalThis.fetch
globalThis.fetch = async (...args) => {
  const response = await download(...args)
  if (response.status === 206) ranges++
  return response
}
export default { async fetch(request) {
  const [name, a, b] = await request.json()
  if (name === "wake") return new Response(null)
  if (name === "wasm") return Response.json(wasm())
  if (name === "stats") return Response.json({ count, ranges })
  const path = name === "geocode" ? "/geocode?q=" + encodeURIComponent(a) : "/reverse?lat=" + a + "&lng=" + b
  const response = await worker.fetch(new Request("https://worker" + path))
  count++
  return response
} }`)
  writeFileSync(join(home, "c.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name="main", worker=(compatibilityDate="2026-11-01", limits=(memoryMb=128),
    bindings=[(name="GEOCODELM_FALLBACK",service="assets")], modules=[${modules.join(",")}],
    globalOutbound="r2")), (name="assets",disk="${resolve("apps/worker-geocoder/dist")}"),
    (name="r2",network=(allow=["public"],tlsOptions=(trustBrowserCas=true)))],
  sockets=[(name="http",address="127.0.0.1:${http}",http=(),service="main")]);`)
}

function scenarios(): [string, Call[]][] {
  if (panel) return [["concurrent R2", publicCalls(panel)]]
  const mixed: Call[] = [
    ["geocode", "Parikino, Whanganui"],
    ["geocode", "Toulouse"], ["suggest", "San Fr"], ["geocode", "Florenz"],
    ["geocode", "Springfield, Illinois", { country: "US" }], ["suggest", "San", { country: "US" }],
    ["reverseGeocode", 48.8584, 2.2945], ["geocodeBatch", ["Berlin", "東京", "São Paulo", "北京"]],
    ["suggest", "上海", { country: "CN" }], ["suggest", "shan", { country: "CN" }],
    ["reverseGeocodeBatch", [{ lat: 51.4, lng: 103.7 }, { lat: 40.7, lng: -74 }]],
  ]
  // The release includes the SDK inputs, but no address corpus. Exercise both
  // Worker layouts on a fresh checkout without changing the benchmark sample.
  if (process.argv.includes("--smoke")) {
    if (!service) return [["mixed", mixed]]
    const queries = ["Tallinn, Eesti", "Shibuya, Tokyo", "Luxembourg City", "Novi Sad, Serbia"]
    return [["concurrent cold (smoke)", queries.map(text => ["geocode", text])]]
  }
  const rows: { country: string; query: string }[] = readFileSync("datasets/addresses/tuning.jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line))
  const sample = Array.from({ length: 150 }, (_, i) => rows[Math.floor((i + 0.5) * rows.length / 150)])
  const countries = new Set(sample.map(r => r.country)).size
  if (countries < 30) throw new Error("Need at least 30 countries")
  const given = "US GB CA AU DE FR ES IT NL BR JP CN".split(" ")
  // These four tuning rows exercise distinct country packs and include world
  // fallbacks. Replay the same workload in two fresh pairs of isolates.
  const cold = [50, 86, 93, 129].map(i => sample[i])
  if (new Set(cold.map(r => r.country)).size !== 4) throw new Error("Expected four distinct cold countries")
  const coldCalls: Call[] = cold.map(r => ["geocode", r.query])
  const codes = cold.map(r => r.country).join(" ")
  return [
    ["mixed", mixed],
    [`sequential cold (${codes})`, coldCalls],
    [`concurrent cold (${codes})`, coldCalls],
    [`worldwide (150, ${countries} countries)`, sample.map(r => ["geocode", r.query])],
    ["country given (12)", given.map(country => ["geocode", "San José", { country }])],
    ["world model alone", sample.map(r => ["forward", r.query])],
    ...sizes.map(size => [size + " standalone", [["map", size]]] as [string, Call[]]),
  ]
}

function config(home: string, http: number, world?: number) {
  const modules: string[] = []
  function embed(name: string, path: string) {
    const file = "module-" + modules.length
    copyFileSync(path, join(home, file))
    modules.push(`(name = "${name}", ${name.endsWith(".wasm") ? "wasm" : "esModule"} = embed "${file}")`)
  }
  modules.push('(name = "main.js", esModule = embed "main.js")')
  for (const f of ["worker.js", "world-worker.js", "world.js", "reverse.js", ...readdirSync(join(files, "wasm")).map(f => "files/wasm/" + f)]) embed(f, join(dist, f))
  for (const size of sizes) for (const f of ["index.js", "map.wasm"]) embed(size + "/" + f, resolve("models/reverse", size, "dist", f))
  writeFileSync(join(home, "main.js"), `
import map5 from "./5mb/map.wasm"
import map2 from "./2mb/map.wasm"
const wasm = (${trackWasm.toString()})()
let held, sdk, worldCalls = 0
export default { async fetch(request, env) {
  // Let the shipped handler own the request body, model initialization and retries.
  if (new URL(request.url).pathname === "/") {
    const response = await (await import("./world-worker.js")).default.fetch(request, env)
    if (response.ok) worldCalls++
    return response
  }
  const [name, ...args] = await request.json()
  if (name === "wake") return new Response(null)
  if (name === "worldCalls") return Response.json(worldCalls)
  if (name === "wasm") return Response.json(wasm())
  if (name === "map") {
    const large = args[0] === "5mb"
    const binding = large ? env.LARGE : env.SMALL
    const read = async file => (await binding.fetch("https://disk/" + file)).arrayBuffer()
    const module = large ? await import("./5mb/index.js") : await import("./2mb/index.js")
    held = await module.create({"map.wasm": large ? map5 : map2, "map.bin": await read("map.bin"), ...large && {"names.bin": await read("names.bin")}})
    return Response.json(held.reverse(51.4, 103.7))
  }
  const api = sdk ??= await import("./worker.js")
  return Response.json(await api[name](...args))
} }`)
  const assets = process.argv.find(a => a.startsWith("--assets="))?.slice(9)
  const disks = { GEOCODELM: assets ? resolve(assets) : files, LARGE: resolve("models/reverse/5mb/dist"), SMALL: resolve("models/reverse/2mb/dist") }
  const bindings = Object.keys(disks).map(name => `(name = "${name}", service = "${name}")`)
  const target = (bindings: string[]) => `(compatibilityDate = "2026-01-01", limits = (memoryMb = 128), bindings = [${bindings.join(", ")}], modules = [${modules.join(",\n")}])`
  writeFileSync(join(home, "c.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main),
  ${world ? '(name = "world", worker = .separate),' : ""}
  ${Object.entries(disks).map(([name, path]) => `(name = "${name}", disk = "${path}")`).join(", ")}],
  sockets = [(name = "http", address = "127.0.0.1:${http}", http = (), service = "main")
    ${world ? `, (name = "model", address = "127.0.0.1:${world}", http = (), service = "world")` : ""}]);
const main :Workerd.Worker = ${target(world ? [...bindings, '(name = "WORLD", service = "world")'] : bindings)};
${world ? "const separate :Workerd.Worker = " + target(bindings) + ";" : ""}`)
}

async function call(http: number, args: Call) {
  const r = await fetch("http://127.0.0.1:" + http + (args[0] === "forward" ? "/" : "/probe"), { method: "POST", body: JSON.stringify(args), signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(await r.text())
  return args[0] === "wake" ? null : r.json()
}

async function monitor(ws: WebSocket, http: number) {
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail })
  let id = 0
  async function send(method: string) {
    let reply: { result?: { usedSize: number; backingStorageSize: number }; error?: unknown } | undefined
    ws.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.id === id) reply = message }
    ws.send(JSON.stringify({ id: ++id, method }))
    // Idle isolates need a request to service HeapProfiler. Don't dereference weak refs here.
    for (let i = 0; !reply; i++) {
      if (i > 500) throw new Error("Inspector timeout: " + method)
      await sleep(2)
      if (!reply) await call(http, ["wake"])
    }
    if (reply.error || !reply.result) throw new Error(JSON.stringify(reply))
    return reply.result
  }
  async function usage() {
    const { usedSize, backingStorageSize } = await send("Runtime.getHeapUsage")
    const linear = await call(http, ["wasm"])
    const total = usedSize + backingStorageSize + linear
    if (!Number.isFinite(total)) throw new Error("Missing V8 counters")
    return { heap: usedSize, buffers: backingStorageSize, linear, total }
  }
  async function collect() {
    for (let i = 0; i < 3; i++) await send("HeapProfiler.collectGarbage")
    return usage()
  }
  let peak = await collect(), at = 0
  return {
    async sample(i: number) {
      const current = await usage()
      if (current.total > peak.total) { peak = current; at = i }
    },
    async report(label: string, digest = "") {
      const held = await collect()
      if (label.includes("standalone") && !held.linear) throw new Error("WASM tracking failed")
      console.log(label.padEnd(32), ...Object.values(peak).map(MB), "at", at, "retained", ...Object.values(held).map(MB), digest)
    },
  }
}

async function worker(binary: string, label: string, calls: Call[]) {
  const [http, inspector] = await Promise.all([port(), port()])
  const world = service && !["map", "forward"].includes(calls[0][0]) ? await port() : undefined
  const home = mkdtempSync(join(tmpdir(), "isolate-"))
  const sockets: WebSocket[] = []
  let server: ReturnType<typeof spawn> | undefined
  try {
    if (panel) publicConfig(home, http)
    else config(home, http, world)
    server = spawn(binary, ["serve", "--inspector-addr=127.0.0.1:" + inspector, join(home, "c.capnp")], { stdio: ["ignore", "ignore", "inherit"] })
    for (let i = 0; ; i++) {
      try { await call(http, ["wake"]); break } catch (error) {
        if (server.exitCode !== null || i >= 100) throw error
        await sleep(50)
      }
    }
    function connect(name: string, port: number) {
      const socket = new WebSocket(`ws://127.0.0.1:${inspector}/${name}`)
      sockets.push(socket)
      return monitor(socket, port)
    }
    const main = await connect("main", http)
    const separate = world && await connect("world", world)
    const digest = createHash("sha256")
    async function sample(i: number) {
      await Promise.all([main.sample(i), separate && separate.sample(i)])
    }
    if (label.startsWith("concurrent")) {
      // Start all four before awaiting any. Poll during loading and sample again
      // on completion. Only one inspector command per socket may be outstanding.
      let finished = 0
      for (let offset = 0; offset < calls.length; offset += 4) {
        const pending = calls.slice(offset, offset + 4).map(args => call(http, args).finally(() => { finished++ }))
        const results = Promise.allSettled(pending)
        do { await sample(finished) } while (finished < offset + pending.length)
        await sample(finished)
        for (const result of await results) {
          if (result.status === "rejected") throw result.reason
          digest.update(JSON.stringify(result.value) + "\n")
        }
      }
      if (panel) {
        const { count, ranges } = await call(http, ["stats"])
        if (count !== calls.length || ranges < count) throw Error("Worker restarted or did not use the public map")
        console.log(count, "queries,", ranges, "partial responses, zero resets")
      }
    } else {
      for (const [i, args] of calls.entries()) {
        const response = await call(http, args)
        if (["map", "reverseGeocode", "reverseGeocodeBatch"].includes(args[0]) && !response) throw new Error("Missing reverse result")
        digest.update(JSON.stringify(response) + "\n")
        await sample(i + 1)
      }
    }
    const hash = digest.digest("hex").slice(0, 16)
    await main.report(label, "responses " + hash)
    if (separate && world) {
      await separate.report("  WORLD service")
      if ((label.startsWith("worldwide") || label.includes(" cold ")) && !await call(world, ["worldCalls"])) throw new Error("This SDK never called WORLD")
    }
    return hash
  } finally {
    for (const socket of sockets) socket.close()
    server?.kill()
    rmSync(home, { recursive: true, force: true })
  }
}

if (process.argv[3] === "--component") await component(process.argv[4])
else {
  if (!process.argv.includes("--worker-only")) {
    console.log("Node: raw B, median open ms, retained heap/external/wasm/total MB, open before GC, first retained, warm retained, warm before GC, first query ms")
    for (const name of components) execFileSync(process.execPath, ["--expose-gc", import.meta.filename, dist, "--component", name], { stdio: "inherit" })
  }
  if (!process.argv.includes("--node-only")) {
    const binary = process.env.WORKERD ?? globSync(join(homedir(), `.bun/install/cache/@cloudflare/workerd-${process.platform}-${process.arch}@*/bin/workerd`)).sort().at(-1) ?? "workerd"
    console.log(dist, execFileSync(binary, ["--version"], { encoding: "utf8" }).trim(), "peak and retained heap/buffers/wasm/total MB")
    console.log("Sampled peaks, per isolate. Sequential samples follow each reply. Concurrent samples include in-flight requests.")
    const only = process.argv.find(a => a.startsWith("--scenario="))?.slice(11)
    const selected = scenarios().filter(([label]) => !only || label.startsWith(only))
    if (!selected.length) throw new Error("Unknown scenario: " + only)
    let sequential: string | undefined
    for (const [label, calls] of selected) {
      const hash = await worker(binary, label, calls)
      if (label.startsWith("sequential")) sequential = hash
      if (label.startsWith("concurrent") && sequential && hash !== sequential) throw new Error("Cold responses differ")
    }
  }
}
