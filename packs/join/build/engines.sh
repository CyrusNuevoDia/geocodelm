#!/bin/bash
# packs/join/build/engines.sh [built package] : the package in Node, workerd and Chromium, with nothing set up but what packs/NOTES.md says.
set -e
from=$(realpath "${1:-packs/join/dist}"); work=$(mktemp -d); cp -rL "$from" "$work/package"
node -e 'const rows = require("fs").readFileSync("data/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l).query); process.stdout.write("export const texts = " + JSON.stringify(rows.filter((_, i) => i % 150 === 0)))' > "$work/texts.js"
cd "$work"; echo '{"type":"module"}' > package.json
cat > calls.js <<'J'
import { texts } from "./texts.js"
/** One checksum over every answer, so that the three can be compared. */
export async function calls(g, some = texts) {
  const answers = []
  for (const text of some) answers.push(await g.geocode(text))
  for (const country of ["US", "FR", "JP", "CN", "BR"]) answers.push(await g.geocode("Springfield", { country }), await g.geocode("San José", { country }))
  for (let i = 0; i < 300; i++) answers.push(await g.reverseGeocode(((i * 37) % 170) - 85, ((i * 71) % 360) - 180))
  let hash = 7
  for (const c of JSON.stringify(answers)) hash = (Math.imul(hash, 31) + c.codePointAt(0)) | 0
  return `${answers.length} calls, ${answers.filter(Boolean).length} answered, checksum ${hash}`
}
J
cat > node.mjs <<'J'
import * as g from "./package/index.js"
import { calls } from "./calls.js"
console.log("node", await calls(g))
J
node node.mjs
cat > files.mjs <<'J'
// A host for files/ that counts, is slow when asked to be, and fails the first request for one file.
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
let asked = [], failing = "XX"
createServer(async ({ url }, r) => {
  const path = decodeURIComponent(url.slice(1))
  if (path === "asked") return r.end(asked.splice(0).join(" "))
  if (path.startsWith("fail/")) return (failing = path.slice(5)), r.end()
  if (path === "") return r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>")
  asked.push(path.replace(/^package\//, "").replace(/^files\//, ""))
  if (path.includes(`/${failing}.bin`)) return (failing = "XX"), r.writeHead(503).end()
  await new Promise((done) => setTimeout(done, 30))
  try { const body = readFileSync(path); r.writeHead(200, { "content-type": path.endsWith("js") ? "text/javascript" : "application/octet-stream" }).end(body) } catch { r.writeHead(404).end() }
}).listen(8790)
J
node files.mjs & files=$!
trap 'kill $files 2>/dev/null' EXIT
sleep 0.5
cat > main.js <<'J'
import * as g from "./package/worker.js"
import { calls } from "./calls.js"
import { texts } from "./texts.js"
export default { async fetch(request) {
  const { pathname, searchParams } = new URL(request.url)
  try {
    if (pathname === "/one") return Response.json(await g.geocode(searchParams.get("q"), searchParams.get("in") ? { country: searchParams.get("in") } : {}))
    if (pathname === "/some") return new Response(await calls(g, texts.slice(+searchParams.get("from"), +searchParams.get("to"))))
    return new Response(await calls(g))
  } catch (error) { return new Response(error.message, { status: 500 }) }
} }
J
config() { # $1 the binding of GEOCODELM
  echo 'using Workerd = import "/workerd/workerd.capnp";'
  echo "const config :Workerd.Config = (services = [(name = \"main\", worker = .main), (name = \"files\", disk = \"$work/package/files\"), (name = \"internet\", network = (allow = [\"private\", \"public\", \"local\"]))], sockets = [(name = \"http\", address = \"127.0.0.1:8787\", http = (), service = \"main\")]);"
  echo "const main :Workerd.Worker = (compatibilityDate = \"2026-01-01\", bindings = [(name = \"GEOCODELM\", $1)], modules = ["
  echo '(name = "main.js", esModule = embed "main.js"), (name = "calls.js", esModule = embed "calls.js"), (name = "texts.js", esModule = embed "texts.js"), (name = "package/worker.js", esModule = embed "package/worker.js"), (name = "package/world.js", esModule = embed "package/world.js"), (name = "package/reverse.js", esModule = embed "package/reverse.js"),'
  for f in package/files/wasm/*; do echo "(name = \"$f\", wasm = embed \"$f\"),"; done
  echo ']);'
}
memory() { echo "  resident memory $1: $(($(ps -o rss= -p $server) / 1024)) MB"; }
for way in 'service = "files"' 'text = "http://127.0.0.1:8790/package/files"'; do
  config "$way" > c.capnp
  workerd serve c.capnp & server=$!
  sleep 1.5
  echo "workerd, GEOCODELM is $way"
  memory "at the start"
  curl -s 127.0.0.1:8790/fail/PT > /dev/null
  # One caller that hangs up at once, then three at the same time: they share the loads.
  curl -s -m 0.05 '127.0.0.1:8787/one?q=Lisboa&in=PT' > /dev/null || true
  for i in 1 2 3; do curl -s -m 20 -w ' %{time_total} s\n' '127.0.0.1:8787/one?q=Lisboa&in=PT' & p[$i]=$!; done; wait ${p[1]} ${p[2]} ${p[3]}
  echo "  again: $(curl -s -m 20 -w ' %{time_total} s' '127.0.0.1:8787/one?q=Lisboa&in=PT')"
  echo "  files asked for: $(curl -s 127.0.0.1:8790/asked)"
  memory "with Portugal"
  echo "  no country: $(curl -s -m 20 -w ' %{time_total} s' '127.0.0.1:8787/one?q=Toulouse')"
  echo "  files asked for: $(curl -s 127.0.0.1:8790/asked)"
  echo "  all calls: $(curl -s -m 100 -w ' %{time_total} s' 127.0.0.1:8787/)"
  echo "  files fetched: $(curl -s 127.0.0.1:8790/asked | wc -w)"
  memory "after all calls"
  kill $server; wait $server 2>/dev/null || true
done
cat > page.mjs <<'J'
import { createRequire } from "node:module"
const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
const asked = async (what) => console.log(`  files asked for, ${what}:`, await (await fetch("http://127.0.0.1:8790/asked")).text() || "none")
const browser = await chromium.launch({ args: ["--no-sandbox"] }), page = await browser.newPage()
await page.goto("http://127.0.0.1:8790/")
await page.evaluate(async () => { globalThis.g = await import("/package/index.js") })
await asked("import")
await fetch("http://127.0.0.1:8790/fail/PT")
console.log("  a load that fails:", JSON.stringify(await page.evaluate(() => g.geocode("Lisboa", { country: "PT" }))))
await asked("then")
console.log("  the next call:", JSON.stringify(await page.evaluate(() => g.geocode("Lisboa", { country: "PT" }))))
await asked("then")
await page.evaluate(() => Promise.all([g.geocode("Toulouse"), g.geocode("Lyon"), g.geocode("Marseille")])); await asked("three at once without a country")
console.log("chromium", browser.version(), await page.evaluate(async () => { const { calls } = await import("/calls.js"); return calls(g) }))
await browser.close()
J
node page.mjs
