import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { openHouses } from "../../../datasets/v5/reader/street.mjs"
import { hash } from "./keys.mjs"

// For tied house numbers the scorer only needs the coordinates of exact
// matches among the top five towns. Compute these once for every city label.
const root = "datasets/v1/houses/"
const dir = root + "photon-261220-e7-atlas/"
const towns = openHouses(".", { townOnly: true, readFileSync: () => readFileSync(root + "towns/towns.zst") })
const index = readFileSync(dir + "city.idx")
const data = readFileSync(dir + "city.bin")
const groups = Array.from({ length: 2048 }, () => [])
for (let i = 8; i < index.length - 16; i += 16) {
  const bytes = data.subarray(index.readUInt32LE(i), index.readUInt32LE(i + 16))
  for (const city of JSON.parse(zstdDecompressSync(bytes))) {
    if (!city) continue
    const hits = towns.search(city, 5).filter(hit => hit.match === "exact")
    if (hits.length) groups[hash(city) % groups.length].push([city, hits.map(hit => [hit.lon, hit.lat])])
  }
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
