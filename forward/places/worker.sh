#!/bin/bash
# forward/places/worker.sh <benchmark|release> <KB>: runs the reader inside Cloudflare's runtime, on 20,000 stored names and
# 20,000 left-out ones, and checks that its answers are the ones Node gives.
set -e
repo=$PWD file=$PWD/data/villages/$1-$2.bin at=$(mktemp -d)
bun build --minify --target=browser --outfile=$at/reader.js forward/places/reader.ts > /dev/null
cp $file $at/villages.bin
node -e '
const { open } = await import(process.argv[1] + "/reader.js")
const { readFileSync, writeFileSync } = await import("node:fs")
const all = readFileSync(process.argv[2], "utf8").split("\n").map((l) => l.split("\t")[0])
const { names } = open(new Uint8Array(readFileSync(process.argv[1] + "/villages.bin")))
const some = (from, to) => Array.from({ length: 20000 }, (_, i) => all[from + Math.floor((i * (to - from)) / 20000)])
writeFileSync(process.argv[1] + "/names.txt", [...some(0, names), ...some(names, all.length - 1)].join("\n"))
' --input-type=module $at $repo/data/villages/$1.tsv
cat > $at/ask.js <<'J'
export async function ask({ open }, bytes, names) {
  const from = Date.now()
  const { find } = open(new Uint8Array(bytes))
  const opened = Date.now()
  const text = names.split("\n").map((name) => JSON.stringify(find(name))).join("\n")
  const print = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("")
  return `${print} ${text.split("\n").filter((l) => l !== "null").length} answered, clock says open ${opened - from} ms, all names ${Date.now() - opened} ms`
}
J
cat > $at/worker.js <<'J'
import * as reader from "./reader.js"
import { ask } from "./ask.js"
import bytes from "villages.bin"
import names from "names.txt"
export default { fetch: async () => new Response(await ask(reader, bytes, names)) }
J
cat > $at/config.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .main)],
  sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]
);
const main :Workerd.Worker = (
  compatibilityDate = "2026-01-01",
  modules = [
    (name = "worker.js", esModule = embed "worker.js"), (name = "reader.js", esModule = embed "reader.js"), (name = "ask.js", esModule = embed "ask.js"),
    (name = "villages.bin", data = embed "villages.bin"), (name = "names.txt", text = embed "names.txt")
  ]
);
J
workerd serve $at/config.capnp & server=$!
trap "kill $server" EXIT
for i in $(seq 50); do curl -s -o /dev/null 127.0.0.1:8787/ && break; sleep 0.2; done
echo "workerd $(curl -s 127.0.0.1:8787/)"
grep VmHWM /proc/$server/status
echo "node    $(node --input-type=module -e '
const at = process.argv[1]
const { readFileSync } = await import("node:fs")
const { ask } = await import(at + "/ask.js")
console.log(await ask(await import(at + "/reader.js"), readFileSync(at + "/villages.bin"), readFileSync(at + "/names.txt", "utf8")))
' $at)"
