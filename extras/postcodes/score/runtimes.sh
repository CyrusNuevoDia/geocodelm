#!/bin/bash
# score/runtimes.sh <size> <forward dist>   Opens the bundle in Node, workerd and Chromium, asks the same searches and times them.
set -e
size=$1 forward=$(realpath "$2") work=$(mktemp -d)
cd "$(dirname "$0")/.."
bun build src/index.ts --target=browser --minify --outfile=dist/index.js > /dev/null
cp dist/index.js "$work/"
grep -c 'node:' "$work/index.js" && { echo "the bundle imports node:"; exit 1; } || true
echo "index.js: $(wc -c < "$work/index.js") bytes, $(brotli -c -q 11 "$work/index.js" | wc -c) with brotli"
cp "dist/$size.bin" "$work/codes.bin"; cp "$forward/places.bin" "$work/places.bin"
cat > "$work/check.js" <<'J'
import { open, openTowns } from "./index.js"
const texts = ["10115 Berlin", "28 rue d'aubervilliers 75018", "90210", "SW1A 1AA", "〒100-0001", "K1A 0B1 Ottawa", "D-80331 München", "Mumbai 400001", "1012 JS Amsterdam", "62392 27038", "Order #48213 has shipped", "Rent is 1200 euros", "04524 서울", "CEP 01310-100", "Agny 62217", "59440 Dourlers", "3350 Weibern", "1250 Broadway", "10115", "Paris"]
const now = () => performance.now()
/** `clock` waits for the clock to move, which workerd only allows after some input or output. */
export async function check(codes, places, clock = () => {}) {
  await clock(); const a = now()
  const post = open(new Uint8Array(codes), { towns: openTowns(places) })
  await clock(); const b = now()
  const first = post.find(texts[0])
  await clock(); const c = now()
  const slowest = Math.max(...texts.map((t) => { const s = now(); post.find(t); return now() - s }))
  const answers = texts.map((t) => post.find(t).slice(0, 1).map((h) => `${h.name}, ${h.country} ${h.confidence.toFixed(2)}`)[0] ?? "-")
  await clock(); const d = now()
  for (let i = 0; i < 200; i++) for (const t of texts) post.find(t)
  await clock(); const e = now()
  const alone = open(new Uint8Array(codes))
  await clock(); const f = now()
  return { openMs: +(b - a).toFixed(1), firstMs: +(c - b).toFixed(1), slowestOfFirstsMs: +slowest.toFixed(1), eachFirstMs: +((d - c) / texts.length).toFixed(2), laterMs: +((e - d) / 200 / texts.length).toFixed(3), openAloneMs: +(f - e).toFixed(2), answers }
}
J
cd "$work"
cat > node.mjs <<'J'
import { readFileSync } from "node:fs"
import { check } from "./check.js"
const read = (n) => { const b = readFileSync(n); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }
console.log("node", JSON.stringify(await check(read("codes.bin"), read("places.bin"))))
J
echo '{"type":"module"}' > package.json
for i in 1 2 3; do node node.mjs | cut -c1-140; done; node node.mjs
cat > worker.js <<'J'
import { check } from "./check.js"
import codes from "./codes.bin"
import places from "./places.bin"
// Nothing but a fetch moves the clock in a Worker.
export default { async fetch(request) { return new URL(request.url).pathname === "/tick" ? new Response("") : Response.json(await check(codes, places, () => fetch("http://127.0.0.1:8787/tick").then((r) => r.text()))) } }
J
cat > c.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "internet", network = (allow = ["private", "public", "local"]))], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "check.js", esModule = embed "check.js"), (name = "index.js", esModule = embed "index.js"), (name = "codes.bin", data = embed "codes.bin"), (name = "places.bin", data = embed "places.bin")]);
J
workerd serve c.capnp & server=$!
sleep 3; echo "workerd $(curl -s 127.0.0.1:8787/)"; echo "workerd again $(curl -s 127.0.0.1:8787/ | cut -c1-120)"; kill $server
cat > page.mjs <<'J'
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
const server = createServer(({ url }, r) => { const n = url.slice(1); r.writeHead(200, { "content-type": n.endsWith("js") ? "text/javascript" : n ? "application/octet-stream" : "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }).end(n ? readFileSync(n) : "<!doctype html>") }).listen(8790)
const browser = await chromium.launch({ args: ["--no-sandbox"] }), page = await browser.newPage()
await page.goto("http://127.0.0.1:8790/")
console.log("chromium", browser.version(), JSON.stringify(await page.evaluate(async () => { const { check } = await import("/check.js"); const get = async (n) => (await fetch(n)).arrayBuffer(); return check(await get("/codes.bin"), await get("/places.bin")) })))
await browser.close(); server.close()
J
node page.mjs
