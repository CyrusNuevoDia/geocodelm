#!/bin/bash
# extras/api/test/engines.sh <joined dist>   Asks the package the same things in Node, workerd and Chromium, with no setup but its own files.
set -e
here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d); cp -rL "$1" "$work/package"; cp "$here/calls.js" "$work/"; cd "$work"
echo '{"type":"module"}' > package.json
cat > node.mjs <<'J'
import * as g from "./package/index.js"
import { writeFileSync } from "node:fs"
import { calls, sum } from "./calls.js"
const answers = await calls(g)
writeFileSync("node.json", JSON.stringify(answers))
console.log("node", sum(answers))
J
node node.mjs
cat > main.js <<'J'
import * as g from "./package/worker.js"
import { calls, sum } from "./calls.js"
export default { async fetch(request) {
  const { pathname, searchParams } = new URL(request.url)
  try {
    if (pathname === "/one") return Response.json(await (g.geocode ? g.geocode(searchParams.get("q")) : g.reverseGeocode(48.8584, 2.2945)))
    return new Response(sum(await calls(g)))
  } catch (error) { return new Response(error.stack, { status: 500 }) }
} }
J
{
  echo 'using Workerd = import "/workerd/workerd.capnp";'
  echo 'const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);'
  echo 'const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = ['
  echo '(name = "main.js", esModule = embed "main.js"), (name = "calls.js", esModule = embed "calls.js"),'
  find package -name '*.js' ! -name index.js | sed 's/.*/(name = "&", esModule = embed "&"),/'
  find package -name '*.bin' | sed 's/.*/(name = "&", data = embed "&"),/'
  find package -name '*.wasm' | sed 's/.*/(name = "&", wasm = embed "&"),/'
  echo ']);'
} > c.capnp
workerd serve c.capnp & server=$!
sleep 3
memory() { echo "workerd memory $1: $(($(ps -o rss= -p $server) / 1024)) MB"; }
memory "before any request"
# Three first requests at once: all have to be answered, from one load.
for i in 1 2 3; do curl -s -w ' %{time_total} s\n' '127.0.0.1:8787/one?q=Lisboa' & done; wait $(jobs -p | grep -v $server)
memory "after a first search"
echo "workerd $(curl -s 127.0.0.1:8787/)"
memory "after every sort of call"
kill $server
cat > page.mjs <<'J'
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
let asked = [], failing = true
const server = createServer(({ url }, r) => {
  const path = url.slice(1)
  asked.push(path)
  // The first try at one file fails, to see that the next call loads it again.
  if (path.endsWith("areas.bin") && failing) { failing = false; return r.writeHead(503).end() }
  try { const body = path ? readFileSync(path) : "<!doctype html>"; r.writeHead(200, { "content-type": path.endsWith("js") ? "text/javascript" : path.endsWith("wasm") ? "application/wasm" : path ? "application/octet-stream" : "text/html" }).end(body) } catch { r.writeHead(404).end() }
}).listen(8790)
const browser = await chromium.launch({ args: ["--no-sandbox"] }), page = await browser.newPage()
await page.goto("http://127.0.0.1:8790/")
const has = await page.evaluate(async () => { globalThis.g = await import("/package/index.js"); return Object.keys(g) })
const loaded = (what) => { console.log(`  ${what}: ${asked.filter((p) => p.startsWith("package")).map((p) => p.slice(8)).join(" ") || "nothing"}`); asked = [] }
loaded("import")
if (has.includes("geocode")) {
  console.log("  a failed load:", await page.evaluate(() => g.geocode("Lisboa").catch((e) => e.message)))
  asked = []
  const at = performance.now()
  console.log("  the next call:", JSON.stringify(await page.evaluate(() => g.geocode("Lisboa"))), Math.round(performance.now() - at), "ms")
  loaded("geocode")
  await page.evaluate(() => g.geocode("90210")); loaded("geocode with a number")
  await page.evaluate(() => g.places("From Oslo to Lima")); loaded("places")
}
if (has.includes("reverseGeocode")) { await page.evaluate(() => g.reverseGeocode(48.8584, 2.2945)); loaded("reverseGeocode") }
console.log("chromium", browser.version(), await page.evaluate(async () => { const { calls, sum } = await import("/calls.js"); return sum(await calls(g)) }))
await browser.close(); server.close()
J
node page.mjs
