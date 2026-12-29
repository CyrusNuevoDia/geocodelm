import { pack } from "./pack.js"
import fs from "node:fs"
import { brotliCompressSync } from "node:zlib"
import { makePrint } from "./sight-key.js"
import { openSights } from "./sights.js"

const path = "../../../packs/sights/dist/"
const limit = Number(process.argv[2] || 27500)
const read = (file) => fs.readFileSync(path + file)
function reader(bytes) {
  let i = 0
  return () => {
    let value = 0, b, shift = 0
    do {
      b = bytes[i++]
      value |= (b & 127) << shift
      shift += 7
    } while (b >= 128)
    return value
  }
}

const all = []
for (const dir of ["", "apart/"]) {
  for (const file of fs.readdirSync(path + dir).sort()) {
    if (!/^[A-Z]{2}\.bin$/.test(file)) continue
    if (/^(AN|CS|SU|YU)\./.test(file)) continue
    const country = file === "DD.bin" ? "DE" : file.slice(0, 2)
    const data = read(dir + file), n = data.readUInt32LE()
    let p = 36
    const [text, y, x, views, kinds, counts, prints, halves] = Array.from(
      { length: 8 },
      (_, i) => data.subarray(p, p += data.readUInt32LE(4 + 4 * i)),
    )
    if (p !== data.length) throw Error(file)
    const names = text.toString().split("\n"), lat = reader(y), lng = reader(x)
    for (let i = 0, j = 0; i < n; j += counts[i++]) {
      const a = lat(), b = lng(), v = views[i], kind = kinds[i]
      if (v < 96 || !names[i]) continue
      const score = v + (kind === 3 ? 5 : kind === 1 ? -21 : 0)
      const aliases = []
      for (let t = j; t < j + counts[i]; t++) {
        aliases.push(prints.readUIntLE(t * 3, 3) | ((halves[t >> 1] >> (4 * (t & 1))) & 15) << 24)
      }
      all.push({ name: names[i], country, v, kind, a, b, score, aliases })
    }
  }
}
all.sort((a, b) => b.score - a.score)

const chosen = all.slice(0, limit)
const { words, endings } = JSON.parse(read("words.bin"))
const vocab = new Set(
  chosen.flatMap((p) =>
    p.name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) || []
  ),
)
for (const w in words) {
  if (
    !vocab.has(w) &&
    !/(airport|station|museum|church|bridge|square|castle|palace|university|temple|tower|park|mountain)/.test(
      words[w],
    )
  ) delete words[w]
}
const print = makePrint({ words, endings })
// Packed alternate names are already fingerprints. Recognize short
// transport codes without recovering the original strings.
const codes = new Set()
for (let i = 0; i < 26 ** 3; i++) {
  const s = String.fromCharCode(65 + Math.floor(i / 676), 65 + Math.floor(i / 26) % 26, 65 + i % 26)
  codes.add(print(s))
}
const index = new Map(), yStream = [], xStream = [], meta = [], countries = []
function delta(coords, x) {
  const z = (x << 1) ^ (x >> 31)
  if (z >= 32768) throw Error("coordinate overflow")
  if (z >= 128) coords.push((z & 127) | 128, z >> 7)
  else coords.push(z)
}
for (const [country, places] of Map.groupBy(chosen, (s) => s.country)) {
  countries.push([country, places.length])
  let y = 0, x = 0
  for (const s of places.sort((a, b) => Math.floor(a.b / 2000) - Math.floor(b.b / 2000) || a.a - b.a)) {
    s.id = meta.length
    const a = Math.round((s.a / 500 - 90) * 64), b = Math.round((s.b / 500 - 180) * 64)
    delta(yStream, a - y)
    delta(xStream, (b - x + 34560) % 23040 - 11520)
    y = a
    x = b
    meta.push(Math.min(31, Math.round((s.v - 80) / 4)) * 8 + s.kind)
  }
}
for (const s of chosen) {
  if (s.kind === 3) { for (const k of s.aliases) if (codes.has(k) && !index.has(k)) index.set(k, s.id) }
}
for (const s of [...chosen].sort((a, b) => b.v - a.v)) {
  const add = (k) => {
    if (!index.has(k)) index.set(k, s.id)
  }
  add(print(s.name))
  if (s.kind === 3 && s.v >= 144) { for (const k of s.aliases) add(k) }
  for (let j = 0; j < s.aliases.length && s.v / 8 >= Number(process.argv[3] || 18) + Math.log2(j + 1); j++) {
    add(s.aliases[j])
  }
}
const [table, fingerprints] = pack(
  new Map([...index].map(([key, id]) => [String.fromCharCode(key, key >>> 16), id])),
  14,
  Math.ceil(Math.log2(chosen.length)),
)
const bytes = Buffer.concat([
  Buffer.from(JSON.stringify([countries, chosen.length, words, endings, table]) + "\n"),
  Buffer.from(yStream),
  Buffer.from(xStream),
  Buffer.from(meta),
  fingerprints,
])
const match = openSights(bytes)
for (const p of chosen) {
  if (index.get(print(p.name)) !== p.id) continue
  const h = match(p.name)
  if (
    h?.country !== p.country || Math.abs(h.lat + 90 - p.a / 500) > .008 ||
    Math.abs((h.lng + 720 - p.b / 500) % 360 - 180) > .008
  ) throw Error(p.name)
}
fs.writeFileSync("sights.bin", bytes)
console.log({
  points: chosen.length,
  prints: index.size,
  words: Object.keys(words).length,
  raw: bytes.length,
  brotli: brotliCompressSync(bytes).length,
})
