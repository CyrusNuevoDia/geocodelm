#!/bin/bash
# models/router/build/runtimes.sh <router.bin> : opens it in Node, workerd and Chromium, times it, and checks that all three answer the same.
set -e
work=$(mktemp -d); cp "$1" "$work/router.bin"
bun build models/router/src/index.ts --target=browser --minify --outfile="$work/index.js" > /dev/null
if grep -q 'node:' "$work/index.js"; then echo "the bundle imports node:"; exit 1; fi
echo "index.js: $(wc -c < "$work/index.js") bytes, $(brotli -c -q 11 "$work/index.js" | wc -c) after brotli. router.bin: $(wc -c < "$work/router.bin"), $(brotli -c -q 11 --lgwin=24 "$work/router.bin" | wc -c) after brotli"
node -e 'const rows = require("fs").readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l).query); process.stdout.write("export const texts = " + JSON.stringify(rows.filter((_, i) => i % 11 === 0)))' > "$work/texts.js"
cat > "$work/check.js" <<'J'
import { openRouter } from "./index.js"
import { texts } from "./texts.js"
/** `clock` waits for the clock to move, which workerd only allows after some input or output. */
export async function check(bytes, clock = () => {}) {
  await clock(); const a = performance.now()
  const router = openRouter(bytes)
  await clock(); const b = performance.now()
  router.route(texts[0])
  await clock(); const c = performance.now()
  const answers = texts.map((t) => router.route(t, 3).map((r) => r.country + r.probability.toFixed(6)).join())
  await clock(); const d = performance.now()
  for (const t of texts) router.route(t, 3)
  await clock(); const e = performance.now()
  let sum = 0
  for (const s of answers.join("|")) sum = (Math.imul(sum, 31) + s.codePointAt(0)) >>> 0
  const long = "Rua Doutor João Alves de Lima 1200, Bairro Jardim das Flores, ".repeat(4)
  await clock(); const f = performance.now()
  for (let i = 0; i < 20; i++) router.route(long)
  await clock(); const g = performance.now()
  return `open ${(b - a).toFixed(1)} ms, first search ${(c - b).toFixed(1)}, ${texts.length} searches the first time ${((d - c) / texts.length).toFixed(3)} each, again ${((e - d) / texts.length).toFixed(3)}, one of 250 letters ${((g - f) / 20).toFixed(2)}, answers ${sum.toString(16)}`
}
J
cd "$work"; echo '{"type":"module"}' > package.json
cat > node.mjs <<'J'
import { readFileSync } from "node:fs"
import { check } from "./check.js"
console.log("node", await check(new Uint8Array(readFileSync("router.bin")).buffer))
J
for i in 1 2 3; do node node.mjs; done
cat > worker.js <<'J'
import { check } from "./check.js"
import bytes from "./router.bin"
// Nothing but a fetch moves the clock in a Worker.
export default { async fetch(request) { return new Response(new URL(request.url).pathname === "/tick" ? "" : await check(bytes, () => fetch("http://127.0.0.1:8787/tick").then((r) => r.text()))) } }
J
cat > c.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "internet", network = (allow = ["private", "public", "local"]))], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "check.js", esModule = embed "check.js"), (name = "texts.js", esModule = embed "texts.js"), (name = "index.js", esModule = embed "index.js"), (name = "router.bin", data = embed "router.bin")]);
J
for i in 1 2 3; do workerd serve c.capnp & server=$!; sleep 2; echo "workerd $(curl -s 127.0.0.1:8787/)"; kill $server; sleep 0.5; done
cat > page.mjs <<'J'
import { createRequire } from "node:module"
import { createServer } from "node:http"
import { readFileSync } from "node:fs"
const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
const server = createServer(({ url }, r) => { const n = url.slice(1); r.writeHead(200, { "content-type": n.endsWith("js") ? "text/javascript" : n ? "application/octet-stream" : "text/html", "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }).end(n ? readFileSync(n) : "<!doctype html>") }).listen(8790)
const browser = await chromium.launch({ args: ["--no-sandbox"] })
for (let i = 0; i < 3; i++) {
  const page = await browser.newPage()
  await page.goto("http://127.0.0.1:8790/")
  console.log("chromium", browser.version(), await page.evaluate(async () => (await import("/check.js")).check(await (await fetch("/router.bin")).arrayBuffer())))
}
await browser.close(); server.close()
J
node page.mjs
