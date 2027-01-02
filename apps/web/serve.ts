// node apps/web/serve.ts [port]
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, resolve } from "node:path"

const types: Record<string, string> = {
  ".webp": "image/webp", ".mp4": "video/mp4", ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".bin": "application/octet-stream",
  ".json": "application/json", ".txt": "text/plain; charset=utf-8",
}
export function serve(port: number) {
  return createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname
    const page = path === "/" ? "/index.html" : path
    const root = page.startsWith("/files/") || page === "/geocodelm.js"
      ? resolve(import.meta.dirname, "../../datasets/page/film")
      : /^\/(forward|reverse)\//.test(page) ? resolve(import.meta.dirname, "../../datasets/page/site") : import.meta.dirname
    const body = /^\/(?:(?:forward|reverse)\/)?(?:files\/(?:br\/|wasm\/)?)?[\w.-]+$/.test(page) && types[extname(page)] ? await readFile(root + page).catch(() => null) : null
    res.setHeader("Cache-Control", "no-cache")
    if (!body) return res.writeHead(404).end()
    res.writeHead(200, { "Content-Type": types[extname(page)], "Content-Length": body.length }).end(body)
  }).listen(port, "127.0.0.1")
}
if (import.meta.main) {
  const port = Number(process.argv[2] ?? 8790)
  serve(port).on("listening", () => console.log(`geocodelm at http://127.0.0.1:${port}/`))
}
