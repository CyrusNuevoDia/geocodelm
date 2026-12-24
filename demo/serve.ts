// node demo/serve.ts [port], for looking at demo/dist locally
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname } from "node:path"

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm" }
const root = new URL("dist/", import.meta.url)
createServer(async (request, response) => {
  const url = new URL("." + new URL(request.url!, "http://localhost").pathname.replace(/\/$/, "/index.html"), root)
  const body = url.href.startsWith(root.href) ? await readFile(url).catch(() => null) : null
  response.writeHead(body ? 200 : 404, { "content-type": TYPES[extname(url.pathname)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body)
}).listen(+(process.argv[2] ?? 8788), "127.0.0.1")
