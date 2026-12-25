#!/bin/bash
# packs/join/build/probe.sh : can DecompressionStream read brotli here, and what does an open pack hold?
cat > /tmp/d.mjs <<'J'
export const can = () => ["brotli", "gzip"].map((f) => { try { new DecompressionStream(f); return f + " yes" } catch (e) { return f + " no: " + e.message } }).join(", ")
J
cd /tmp; node -e 'import("/tmp/d.mjs").then((m) => console.log("node", m.can()))'
cat > w.js <<'J'
import { can } from "./d.mjs"
export default { async fetch() { let more = ""; try { const c = await import("cloudflare:workers"); more = Object.keys(c).join() } catch (e) { more = e.message } return new Response(can() + " | import.meta.url " + import.meta.url + " | " + more) } }
J
cat > c.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);
const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = [(name = "w.js", esModule = embed "w.js"), (name = "d.mjs", esModule = embed "d.mjs")]);
J
workerd serve c.capnp & server=$!; sleep 2; echo "workerd $(curl -s 127.0.0.1:8787/)"; kill $server
cat > p.mjs <<'J'
import { createRequire } from "node:module"
const { chromium, } = createRequire("/usr/local/lib/node_modules/")("playwright")
const b = await chromium.launch({ args: ["--no-sandbox"] }), p = await b.newPage()
console.log("chromium", b.version(), await p.evaluate(() => ["brotli", "gzip"].map((f) => { try { new DecompressionStream(f); return f + " yes" } catch (e) { return f + " no: " + e.message } }).join(", ")))
await b.close()
J
node p.mjs
cd - > /dev/null
cat > /tmp/m.ts <<'J'
import { readFileSync } from "node:fs"
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib"
const { openPack } = await import(process.cwd() + "/packs/engine/index.ts")
const held = () => { gc!(); gc!(); const m = process.memoryUsage(); return (m.heapUsed + m.arrayBuffers) / 1e6 }
const keep = []
for (const c of "US FR CN IN DE JP GB BR MX RU ID IR PK TH NG CH NL PT KR AR".split(" ")) {
  const raw = readFileSync(`packs/dist/${c}.bin`)
  const small = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 } })
  let t = performance.now(); brotliDecompressSync(small); const un = performance.now() - t
  const before = held()
  t = performance.now()
  const p = openPack(new Uint8Array(raw).buffer); const open = performance.now() - t
  const after = held()
  t = performance.now(); p.find("Springfield 90210 Main Street", 5); const first = performance.now() - t
  const later = held()
  keep.push(p)
  console.log(c, "raw", (raw.length / 1e6).toFixed(2), "br", small.length, "unpack ms", un.toFixed(1), "open ms", open.toFixed(0), "held MB", (after - before).toFixed(1), "after a search", (later - before).toFixed(1), "x raw", ((later - before) / raw.length * 1e6).toFixed(2), "first search ms", first.toFixed(1))
}
J
node --expose-gc /tmp/m.ts
