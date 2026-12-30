// node models/countries/engine/runtime.ts <folder of packs> <ISO>... : each pack opened in Node, workerd and Chromium, a new process every time (five of each)
// Times to open and to search, and whether all three give the same answers to the country's tuning searches.
import { execFileSync, spawn } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { isHeld, rows } from "../../../evals/countries/test/regional/rows.ts"

const RUNS = 5
const [folder, ...countries] = process.argv.slice(2)
const home = mkdtempSync(join(tmpdir(), "packs-"))
writeFileSync(join(home, "guest.ts"), `import { openPack } from "${resolve(import.meta.dirname, "index.ts")}"
export function run(bytes: ArrayBuffer, queries: string[]) {
  // Workers only count whole milliseconds, so searches are timed together.
  const from = performance.now()
  const pack = openPack(bytes)
  const opened = performance.now()
  const answers = queries.map((q) => JSON.stringify(pack.find(q)))
  return { open: opened - from, search: (performance.now() - opened) / queries.length, answers }
}`)
execFileSync("bun", ["build", join(home, "guest.ts"), "--outfile", join(home, "guest.js"), "--target=browser", "--format=esm", "--minify"])
console.log(`reader, bundled and minified: ${readFileSync(join(home, "guest.js")).length} bytes`)
type Run = { open: number; search: number; answers: string[] }

async function inNode(country: string, queries: string[]): Promise<Run> {
  writeFileSync(join(home, "node.mjs"), `import { readFileSync } from "node:fs"; import { run } from "./guest.js"
const f = readFileSync(process.argv[2]); console.log(JSON.stringify(run(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength), JSON.parse(readFileSync(process.argv[3], "utf8")))))`)
  writeFileSync(join(home, "queries.json"), JSON.stringify(queries))
  return JSON.parse(execFileSync(process.execPath, [join(home, "node.mjs"), `${folder}/${country}.bin`, join(home, "queries.json")], { encoding: "utf8", maxBuffer: 1e9 }))
}
async function inWorkerd(country: string, queries: string[]): Promise<Run> {
  copyFileSync(`${folder}/${country}.bin`, join(home, "pack.bin"))
  writeFileSync(join(home, "main.js"), `import { run } from "./guest.js"; import pack from "./pack.bin"
export default { async fetch(request) { return request.method === "GET" ? new Response("up") : Response.json(run(pack, await request.json())) } }`)
  writeFileSync(join(home, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8791", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [(name = "main.js", esModule = embed "main.js"), (name = "guest.js", esModule = embed "guest.js"), (name = "pack.bin", data = embed "pack.bin")]);`)
  const server = spawn("workerd", ["serve", join(home, "config.capnp")], { stdio: ["ignore", "ignore", "inherit"] })
  for (let tries = 0; ; tries++) {
    if (await fetch("http://127.0.0.1:8791/").then((r) => r.ok, () => false)) break
    if (tries > 200) throw Error("workerd didn't start")
    await sleep(25)
  }
  const result = await (await fetch("http://127.0.0.1:8791/", { method: "POST", body: JSON.stringify(queries) })).json()
  await new Promise((gone) => (server.on("exit", gone), server.kill("SIGKILL")))
  return result
}
const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
async function inChromium(country: string, queries: string[]): Promise<Run> {
  const server = createServer(({ url }, response) => {
    const body = url === "/guest.js" ? readFileSync(join(home, "guest.js")) : url === "/pack" ? readFileSync(`${folder}/${country}.bin`) : "<!doctype html>"
    response.writeHead(200, { "content-type": url === "/guest.js" ? "text/javascript" : url === "/pack" ? "application/octet-stream" : "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }).end(body)
  }).listen(8792)
  const browser = await chromium.launch({ args: ["--no-sandbox"] })
  const page = await browser.newPage()
  await page.goto("http://127.0.0.1:8792/")
  const result = await page.evaluate(async (queries: string[]) => (await import("/guest.js" as string)).run(await (await fetch("/pack")).arrayBuffer(), queries), queries)
  await browser.close()
  await new Promise((gone) => server.close(gone))
  return result
}

const table: Record<string, unknown>[] = []
for (const country of countries) {
  const tuning = rows.filter((r) => !isHeld(r))
  const own = tuning.filter((r) => r.country === country)
  const queries = (own.length >= 30 ? own : tuning).slice(0, 300).map((r) => r.query)
  let first: string[] | undefined
  for (const [runtime, ask] of Object.entries({ Node: inNode, workerd: inWorkerd, Chromium: inChromium })) {
    const runs: Run[] = []
    for (let i = 0; i < RUNS; i++) runs.push(await ask(country, queries))
    first ??= runs[0].answers
    const opens = runs.map((r) => r.open).sort((a, b) => a - b)
    table.push({ country, runtime, "open ms, median": +opens[2].toFixed(1), least: +opens[0].toFixed(1), most: +opens[4].toFixed(1), "mean search ms": +runs.map((r) => r.search).sort((a, b) => a - b)[2].toFixed(2), searches: queries.length, "answers unlike Node's": runs[0].answers.filter((a, i) => a !== first![i]).length })
  }
}
console.table(table)
