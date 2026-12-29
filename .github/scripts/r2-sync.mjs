// node .github/scripts/r2-sync.mjs <cdn-export> [--dry-run] [--force] [--prune] [--prefix v1] [--concurrency 8]
import { createHash, createHmac } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import { join, relative } from "node:path"
import { parseArgs } from "node:util"

const manifest = "r2-manifest.json"
// Bump when upload metadata changes so matching bytes still receive the new headers.
const manifestVersion = 2
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex")
const hmac = (key, data) => createHmac("sha256", key).update(data).digest()
const { R2_PUBLIC_URL, R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    "dry-run": { type: "boolean" },
    force: { type: "boolean" },
    prune: { type: "boolean" },
    prefix: { type: "string", default: "" },
    concurrency: { type: "string", default: "8" },
  },
})
const [root] = positionals
if (positionals.length !== 1) throw new Error("Expected one CDN export directory")
const concurrency = Number(values.concurrency)
if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error("--concurrency must be a positive integer")
const prefix = values.prefix.replace(/^\/+|\/+$/g, "")
if (prefix && !prefix.split("/").every(part => /^[\w-][\w.-]*$/.test(part))) throw new Error("Invalid --prefix")
const key = path => prefix ? prefix + "/" + path : path
const missing = ["R2_PUBLIC_URL", "R2_ACCOUNT_ID", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]
  .filter(name => !process.env[name])
const dryRun = values["dry-run"] || missing.length > 0

function metadata(path) {
  const json = path === "manifest.json" || path === manifest
  const assetCache = prefix ? "public, max-age=31536000, immutable" : "public, max-age=3600, stale-while-revalidate=86400"
  return {
    "cache-control": json ? "public, max-age=300, must-revalidate" : assetCache,
    "content-type": json ? "application/json" : path.endsWith(".wasm") ? "application/wasm" :
      path === "_headers" ? "text/plain; charset=utf-8" : "application/octet-stream",
  }
}

async function write(path, body, hash = sha256(body ?? "")) {
  const method = body ? "PUT" : "DELETE"
  // Path-style requests work with R2 and S3-compatible local development servers.
  const endpoint = process.env.R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
  const url = new URL(`/${R2_BUCKET}/${key(path)}`, endpoint)
  const time = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "")
  const date = time.slice(0, 8)
  const headers = {
    host: url.host, "x-amz-date": time, "x-amz-content-sha256": hash,
    ...(body && metadata(path)),
  }
  const names = Object.keys(headers).sort()
  const signed = names.join(";")
  const canonical = names.map(name => name + ":" + headers[name] + "\n").join("")
  const request = [method, url.pathname, "", canonical, signed, hash].join("\n")
  const scope = date + "/auto/s3/aws4_request"
  const message = ["AWS4-HMAC-SHA256", time, scope, sha256(request)].join("\n")
  const signingKey = scope.split("/").reduce(hmac, "AWS4" + R2_SECRET_ACCESS_KEY)
  const signature = hmac(signingKey, message).toString("hex")
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signed}, Signature=${signature}`
  const response = await fetch(url, { method, headers, body, redirect: "error" })
  await response.body?.cancel()
  if (!response.ok) throw new Error(`${method} ${path} failed with HTTP ${response.status}`)
}

// A public manifest must never be able to name arbitrary bucket keys for --prune.
function asset(path) {
  return /^(?:_headers|manifest\.json|(?:(?:br|gz)\/)?[\w-][\w.-]*\.bin|wasm\/[\w-][\w.-]*\.wasm)$/.test(path)
}

async function remoteFiles() {
  if (!R2_PUBLIC_URL) return { files: {} }
  const url = new URL(key(manifest), R2_PUBLIC_URL.replace(/\/?$/, "/"))
  // Bypass the 5-minute public TTL even for back-to-back releases.
  url.searchParams.set("sync", Date.now())
  const response = await fetch(url, { cache: "no-store" })
  if (response.status === 404) return { files: {} }
  if (!response.ok) throw new Error(`GET ${manifest} failed with HTTP ${response.status}`)
  const { version, files } = await response.json()
  // Preserve old keys across the upgrade so an explicit prune can remove them.
  const managedPath = path => asset(path) || /^[\w-][\w.-]*\.bin\.(br|gz)$/.test(path)
  if ((version !== 1 && version !== manifestVersion) || !files || typeof files !== "object" || Array.isArray(files) ||
      !Object.entries(files).every(([path, hash]) => managedPath(path) && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) {
    throw new Error("Invalid " + manifest)
  }
  return { version, files }
}

async function parallel(paths, operation) {
  const queue = paths.values()
  async function worker() {
    for (const path of queue) await operation(path)
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, paths.length) }, worker))
}

const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter(entry => !entry.isDirectory())
  .map(entry => {
    const path = relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/")
    if (!entry.isFile() || !asset(path)) throw new Error("Unexpected CDN entry: " + path)
    return path
  }).sort()
if (!paths.includes("manifest.json")) throw new Error("Missing CDN export manifest.json")
const { version, files: remote } = await remoteFiles()
const local = {}
await parallel(paths, async path => { local[path] = sha256(await readFile(join(root, path))) })
const changed = paths.filter(path => values.force || version !== manifestVersion || local[path] !== remote[path])
const removed = values.prune ? Object.keys(remote).filter(path => !Object.hasOwn(local, path)) : []
const publish = changed.length > 0 || removed.length > 0 || values.force
if (missing.length) console.log("Missing " + missing.join(", ") + ". No credentials required for a dry run.")
console.log(`${dryRun ? "Dry run" : "R2 sync"}: ${paths.length} files hashed, ${changed.length} uploads, ${removed.length} deletions, ${manifest} ${publish ? "update" : "unchanged"}.`)
if (!dryRun && publish) {
  const upload = async path => write(path, await readFile(join(root, path)), local[path])
  await parallel(changed.filter(path => path !== "manifest.json"), upload)
  if (changed.includes("manifest.json")) await upload("manifest.json")
  await parallel(removed, path => write(path))
  // Retain stale keys until an explicit prune, even across intermediate updates.
  const files = values.prune ? local : { ...remote, ...local }
  await write(manifest, Buffer.from(JSON.stringify({ version: manifestVersion, files }) + "\n"))
  console.log("Published " + key(manifest))
}
