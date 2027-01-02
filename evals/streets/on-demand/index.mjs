import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { openHouses } from "../../../datasets/v6/reader/street.mjs"
import { remote } from "./remote.mjs"
import { httpBucket } from "./http.mjs"

const cacheDir = new URL("../../../datasets/v2/cache/", import.meta.url)

async function verified(digest, cache, download) {
  const path = new URL(digest, cacheDir)
  const matches = bytes => createHash("sha256").update(bytes).digest("hex") === digest
  if (cache) {
    try {
      const saved = await readFile(path)
      if (matches(saved)) return saved
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  const bytes = Buffer.from(await download())
  if (!matches(bytes)) throw Error("Incorrect map data for " + digest)
  if (cache) {
    await mkdir(cacheDir, { recursive: true })
    const temp = new URL(randomUUID(), cacheDir)
    await writeFile(temp, bytes)
    await rename(temp, path)
  }
  return bytes
}

export async function open({
  bucket = httpBucket(), offline = false, reverseOnly = false, cache = true, maxRequests, maxBytes,
} = {}) {
  if (maxRequests !== undefined && (!Number.isSafeInteger(maxRequests) || maxRequests < 0)) {
    throw RangeError("maxRequests must be a nonnegative integer")
  }
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
    throw RangeError("maxBytes must be a nonnegative integer")
  }
  if (offline) return openHouses(fileURLToPath(new URL("../../../datasets/v1/houses/", import.meta.url)))

  return remote({
    bucket, reverseOnly, maxRequests, maxBytes, context: new AsyncLocalStorage(),
    verified: (digest, download) => verified(digest, cache, download),
  })
}
