import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex")
export const json = (path) => JSON.parse(readFileSync(path))
export const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n")
const buffer = Buffer.alloc(1 << 20)
export function fileHash(path, rows) {
  const sha = createHash("sha256")
  const fd = openSync(path, "r")
  let count = 0
  try {
    for (let n; (n = readSync(fd, buffer)) > 0;) {
      const bytes = buffer.subarray(0, n)
      sha.update(bytes)
      if (rows !== undefined) {
        for (let i = bytes.indexOf(10); i >= 0; i = bytes.indexOf(10, i + 1)) count++
      }
    }
    if (rows !== undefined) assert.equal(count, rows, path)
    return sha.digest("hex")
  } finally {
    closeSync(fd)
  }
}

// Keep code, serving assets and test requests independently identifiable.
// Hashing takes place outside the timing window. Filesystem caches may be warm.
export function serviceIdentity(world, towns, registers) {
  const files = [
    "world",
    "towns",
    "query",
    "rank",
    "registers",
    "names",
    "replay",
    "columns",
    "labels",
    "identity",
  ]
  const modules = [
    ...files.map((f) => f + ".mjs"),
    "../../models/autocomplete/index.ts",
    "../../packages/core/src/spelling.ts",
  ]
  const modelSHA256 = hash(Buffer.concat(modules.map((file) => readFileSync(new URL(file, import.meta.url)))))
  const parts = {}
  function record(prefix, base, file) {
    const path = join(base, file)
    parts[prefix + "/" + file] = { bytes: statSync(path).size, sha256: fileHash(path) }
  }
  function directory(prefix, base) {
    for (const file of readdirSync(base, { recursive: true }).sort()) {
      if (statSync(join(base, file)).isFile()) record(prefix, base, file)
    }
  }
  directory("world", world)
  record("towns", towns, "towns.zst")
  if (registers) directory("registers", registers)
  const dataBytes = Object.values(parts).reduce((total, f) => total + f.bytes, 0)
  return { modelSHA256, dataSHA256: hash(JSON.stringify(parts)), dataBytes }
}
