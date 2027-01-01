import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { zstdCompressSync } from "node:zlib"
import { dictionary, townSearch } from "./atlas.mjs"
import { hash } from "./keys.mjs"

// For tied house numbers the scorer only needs the coordinates of exact
// matches among the top five towns. Compute these once for every city label.
const towns = townSearch()
const groups = Array.from({ length: 2048 }, () => [])
for (const city of dictionary("city")) {
  if (!city) continue
  const hits = towns.search(city, 5).filter(hit => hit.match === "exact")
  if (hits.length) groups[hash(city) % groups.length].push([city, hits.map(hit => [hit.lon, hit.lat])])
}
const blocks = groups.map(rows => zstdCompressSync(Buffer.from(JSON.stringify(rows))))
const stride = Math.max(...blocks.map(block => block.length)) + 2
const file = Buffer.alloc(stride * blocks.length)
blocks.forEach((block, i) => {
  file.writeUInt16LE(block.length, i * stride)
  block.copy(file, i * stride + 2)
})
const digest = createHash("sha256").update(file).digest("hex")
const path = "datasets/v5/build/centres-" + digest.slice(0, 16) + ".bin"
writeFileSync(path, file)
console.log(digest, path, file.length, stride)
