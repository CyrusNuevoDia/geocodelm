import { createHash } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { brotliDecompressSync } from "node:zlib"
import { openHouses, openRemote } from "../../../datasets/v1/reader/parallel.mjs"
import { httpBucket } from "./http.mjs"

const cacheDir = new URL("../../../datasets/v1/cache/", import.meta.url)
const startup = {
  gps: "3d0533779d244ed2166b6926c81be0a6d9a742e6ad4c966def843b86cf883d0c",
  both: "85db911fade9612f43bbe672caec9df9a2ec125a0067d9a6944a2e3966459d4b",
}

function matches(bytes, digest) {
  return createHash("sha256").update(bytes).digest("hex") === digest
}

async function bootstrap(bucket, digest, cache, stats) {
  const name = "start-" + digest.slice(0, 16) + ".br"
  const path = new URL(name, cacheDir)
  if (cache) {
    try {
      const saved = await readFile(path)
      if (matches(saved, digest)) return saved
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  const object = await bucket.get(`houses/${name}`)
  if (!object) throw Error("House directory not found")
  const bytes = Buffer.from(await object.arrayBuffer())
  if (!matches(bytes, digest)) throw Error("Incorrect house directory")
  stats.gets++
  stats.bytes += bytes.length
  if (cache) {
    await mkdir(cacheDir, { recursive: true })
    const temp = new URL(name + "." + crypto.randomUUID(), cacheDir)
    await writeFile(temp, bytes)
    await rename(temp, path)
  }
  return bytes
}

function directory(bytes) {
  const raw = brotliDecompressSync(bytes)
  const end = raw.indexOf(10)
  let cursor = end + 1
  return JSON.parse(raw.toString("utf8", 0, end)).map(([start, length]) => {
    const data = raw.subarray(cursor, cursor + length)
    cursor += length
    return { start, data }
  })
}

export async function open({ bucket = httpBucket(), offline = false, reverseOnly = false, cache = true } = {}) {
  if (offline) {
    return openHouses(fileURLToPath(new URL("../../../datasets/v1/houses/", import.meta.url)))
  }
  const stats = { gets: 0, bytes: 0 }
  const digest = reverseOnly ? startup.gps : startup.both
  const spans = directory(await bootstrap(bucket, digest, cache, stats))

  async function get(key, { range }) {
    const start = Number(key.slice(-2)) * 128 * 1024 * 1024 + range.offset
    const span = spans.find(s => start >= s.start && start + range.length <= s.start + s.data.length)
    if (span) {
      const offset = start - span.start
      return { range, arrayBuffer: () => span.data.subarray(offset, offset + range.length) }
    }
    stats.gets++
    stats.bytes += range.length
    return bucket.get(key, { range })
  }

  const db = await openRemote({ get }, { reverseOnly })
  return { ...db, stats: () => ({ ...stats }) }
}
