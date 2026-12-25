# The same survey in Node, Bun, workerd and Chromium.
set -e
node -e 'import("./extras/areas/try/intl.mjs").then((m) => console.log("node", JSON.stringify(m.survey())))'
bun -e 'const m = await import("./extras/areas/try/intl.mjs"); console.log("bun", JSON.stringify(m.survey()))'
mkdir -p /tmp/w && cp extras/areas/try/intl.mjs /tmp/w/ && cd /tmp/w
cat > worker.mjs <<'J'
import { survey } from "./intl.mjs"
export default { async fetch() { return new Response(JSON.stringify(survey())) } }
J
cat > c.capnp <<'J'
using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = (modules = [(name = "worker.mjs", esModule = embed "worker.mjs"), (name = "intl.mjs", esModule = embed "intl.mjs")], compatibilityDate = "2026-01-01"))], sockets = [(name = "http", address = "127.0.0.1:8787", http = (), service = "main")]);
J
workerd serve c.capnp & sleep 2; echo "workerd $(curl -s 127.0.0.1:8787)"; kill %1
cat > page.cjs <<'J'
const { chromium } = require("playwright"), fs = require("fs")
;(async () => { const b = await chromium.launch(); const p = await b.newPage(); await p.goto("about:blank")
const code = fs.readFileSync("intl.mjs", "utf8").replaceAll("export function", "function")
console.log("chromium", JSON.stringify(await p.evaluate(code + ";survey()"))); await b.close() })()
J
node page.cjs
