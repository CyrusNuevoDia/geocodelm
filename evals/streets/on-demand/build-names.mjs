import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { zstdCompressSync } from "node:zlib"
import { townData, townSearch } from "./atlas.mjs"
import { hash } from "./keys.mjs"

const output = "datasets/v6/build"
mkdirSync(output, { recursive: true })
const towns = townSearch()
const { names, count, region, header } = townData()
const countries = new Intl.DisplayNames("en", { type: "region" })

// Materialize the offline scorer's first result for primary place names.
// Keep the full spelling as part of the key because accents affect rank.
const groups = Array.from({ length: 8192 }, () => new Set())
function add(input) {
  groups[hash(input) % groups.length].add(input)
}
for (let i = 0; i < count; i++) {
  const name = names[i]
  if (/[,\p{N}]/u.test(name)) continue
  add(name)
  const { cc } = header.regions[region[i]]
  for (const suffix of [cc, countries.of(cc)]) {
    if (suffix && towns.country(suffix)) add(name + ", " + suffix)
  }
}

const blocks = groups.map(group => {
  const rows = []
  for (const input of group) {
    const [hit] = towns.search(input, 1)
    if (hit) rows.push([input, hit])
  }
  return zstdCompressSync(JSON.stringify(rows))
})
const stride = Math.max(...blocks.map(block => block.length)) + 2
const data = Buffer.alloc(stride * blocks.length)
blocks.forEach((block, i) => {
  data.writeUInt16LE(block.length, stride * i)
  block.copy(data, stride * i + 2)
})
const digest = createHash("sha256").update(data).digest("hex")
const filename = output + "/names-" + digest.slice(0, 16) + ".bin"
writeFileSync(filename, data)
console.log(filename, digest, stride, data.length)
