# Whether the package in <folder> gives the same answers in workerd and Bun as in Node, to every search in the tuning half.
set -e
from=$PWD/$1; mkdir -p /tmp/w; cd /tmp/w
cp $from/index.js $from/areas.bin .
cat > ask.js <<'J'
import { meansArea, openAreas, parsePoint } from "./index.js"
export function ask(bytes, lines) {
  const { find } = openAreas(bytes)
  const answers = lines.trimEnd().split("\n").map((l) => { const { query, options } = JSON.parse(l); return [find(query, options), parsePoint(query)] })
  let hash = 7
  for (const c of JSON.stringify(answers)) hash = (Math.imul(hash, 31) + c.codePointAt(0)) | 0
  return `${answers.length} searches, ${answers.filter(([a]) => a).length} areas, ${answers.filter(([, p]) => p).length} points, checksum ${hash}; Quebec: ${JSON.stringify(find("Québec province"))}`
}
J
cp $OLDPWD/data/areas-test/tuning.jsonl rows.txt
cat > local.mjs <<'J'
import { readFileSync } from "node:fs"
import { ask } from "./ask.js"
const b = readFileSync("areas.bin")
console.log(ask(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), readFileSync("rows.txt", "utf8")))
J
cat > worker.mjs <<'J'
import bytes from "./areas.bin"
import rows from "./rows.txt"
import { ask } from "./ask.js"
export default { async fetch() { return new Response(ask(bytes, rows)) } }
J
cat > c.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = (modules = [(name = "worker.mjs", esModule = embed "worker.mjs"), (name = "ask.js", esModule = embed "ask.js"), (name = "index.js", esModule = embed "index.js"), (name = "areas.bin", data = embed "areas.bin"), (name = "rows.txt", text = embed "rows.txt")], compatibilityDate = "2026-01-01"))], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);
J
echo "node    $(node local.mjs)"; echo "bun     $(bun local.mjs)"
workerd serve c.capnp & sleep 2; echo "workerd $(curl -s 127.0.0.1:8787)"; kill %1
