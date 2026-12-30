// node models/landmarks/build/rare-index.ts [dir=models/landmarks/dist] [budget=1080000] [index=<dir>/index.bin] [out=<dir>/rare.bin]
//
// Build a variable-width retrieval table from the existing country files.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"
import { band, parity, parts, printAt, printOf, PR28_MAGIC } from "../format.ts"
import { openWords } from "../index.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const dir = option("dir", "models/landmarks/dist")
const out = option("out", join(dir, "rare.bin"))
const budget = +option("budget", "1080000")
if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error("Expected a positive byte budget")
const read = (file: string) => new Uint8Array(readFileSync(file)).buffer
const words = openWords(read(join(dir, "words.bin")))
const countries = new Set<string>()
const names = new Map<number, { country: string; score: number }>()
function offer(print: number, country: string, score: number) {
  const prior = names.get(print)
  if (!prior || score > prior.score) names.set(print, { country, score })
}

// Insertion order breaks score ties, both for conflicting names and at the byte limit.
for (const folder of [dir, join(dir, "apart")]) {
  for (const file of readdirSync(folder).sort()) {
    if (!/^[A-Z]{2}\.bin$/.test(file)) continue
    const country = file.slice(0, 2)
    const { head: [count, ...sizes], take } = parts(readFileSync(join(folder, file)), 9)
    const [text, , , views, kinds, aliases, prints, halves] = sizes.map(take)
    const labels = new TextDecoder().decode(text).split("\n")
    countries.add(country)
    for (let s = 0, p = 0; s < count; s++) {
      const key = words.keyOf(labels[s])
      // Favor landmarks over town aliases (already covered by the town packs).
      // Each doubling of alias rank costs a doubling of expected traffic.
      const landmark = kinds[s] === 0 || kinds[s] === 3
      const popularity = views[s] + (landmark ? 8 : 0)
      offer(printOf(key), country, popularity)
      for (let i = 0; i < aliases[s]; i++, p++)
        offer(printAt(prints, halves, p), country, popularity - 8 * Math.log2(2 + i))
    }
  }
}

const sorted = [...names].sort((a, b) => b[1].score - a[1].score)
names.clear()
function compressedSize(bytes: Buffer) {
  return brotliCompressSync(bytes, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
  } }).length
}

let cursor = 0
function encode(file: string, room: number, check: number) {
  // Huffman paths spend fewer equations on countries with more names.
  const tree: number[] = []
  const frequency = new Map([...countries].map(country => [country, 1]))
  for (let i = cursor; i < Math.min(cursor + room, sorted.length); i++) {
    const code = sorted[i][1].country
    frequency.set(code, frequency.get(code)! + 1)
  }
  // Group similarly frequent countries so a probe saves close to log2(group) bits.
  const group = check ? 1 : 3
  const codes = [...countries].sort((a, b) => frequency.get(b)! - frequency.get(a)!)
  const ids = new Map(codes.map((code, i) => [code, Math.floor(i / group)]))
  const count = Math.ceil(codes.length / group)
  const queue = Array.from({ length: count }, (_, id) => ({ id, weight: 0 }))
  for (const code of codes) queue[ids.get(code)!].weight += frequency.get(code)!
  while (queue.length > 1) {
    queue.sort((a, b) => a.weight - b.weight)
    const [a, b] = queue.splice(0, 2)
    queue.push({ id: count + tree.length / 2, weight: a.weight + b.weight })
    tree.push(a.id, b.id)
  }
  const paths: number[][] = []
  function visit(node: number, path: number[]) {
    if (node < count) paths[node] = path
    else for (const bit of [0, 1]) visit(tree[2 * (node - count) + bit], [...path, bit])
  }
  visit(queue[0].id, [])
  const header = Buffer.concat([new Uint8Array(new Uint32Array([PR28_MAGIC, codes.length, check, group]).buffer),
    Buffer.from(codes.join("")), new Uint8Array(Uint16Array.from(tree).buffer)])
  // The packed parity bits are nearly incompressible. Leave room for Brotli framing and a guard byte.
  const bits = (room - header.length - 32) * 8
  if (bits < 64) throw Error("Insufficient room for the rare index")
  const low = new Uint32Array(bits), high = new Uint32Array(bits), values = new Uint8Array(bits)
  let used = 0
  // Eliminate occupied pivots from left to right. Shifting the first
  // remaining set bit to bit zero keeps each row within two machine words.
  function insert(print: number, depth: number, value: number) {
    let { at, lo, hi } = band(print, depth, bits)
    while (low[at]) {
      lo ^= low[at]
      hi ^= high[at]
      value ^= values[at]
      if (!lo) {
        if (!hi) return value === 0
        lo = hi
        hi = 0
        at += 32
      }
      const skip = 31 - Math.clz32(lo & -lo)
      if (skip) {
        lo = (lo >>> skip) | (hi << (32 - skip))
        hi >>>= skip
        at += skip
      }
    }
    low[at] = lo
    high[at] = hi
    values[at] = value
    used++
    return true
  }

  // A conflicting row can only lose its own route. Earlier, more popular
  // names stay intact. Stop before long runs of occupied pivots dominate build time.
  let kept = 0
  while (cursor < sorted.length && used < bits * 0.96) {
    const [print, { country }] = sorted[cursor++]
    const path = paths[ids.get(country)!]
    if (!path.every((bit, depth) => insert(print, depth, bit))) continue
    let j = 0
    while (j < check && insert(print, path.length + j, (print >>> j) & 1)) j++
    if (j === check) kept++
  }
  if (!file) return
  const data = Buffer.alloc(bits / 8 + 1)
  // Back-substitute with a rolling window over the 63 following bits.
  let lo = 0, hi = 0
  for (let i = bits - 1; i >= 0; i--) {
    hi = (hi << 1) | (lo >>> 31)
    lo <<= 1
    lo |= values[i] ^ parity((lo & low[i]) ^ (hi & high[i]))
    data[i >>> 3] |= (lo & 1) << (i & 7)
  }
  const bytes = Buffer.concat([header, data])
  const br = compressedSize(bytes)
  if (br > room) throw Error(`Rare index exceeds budget: ${br}`)
  writeFileSync(file, bytes)
  console.log(`Wrote ${file}: ${kept} names, ${bytes.length} B raw, ${br} B brotli-11 (budget ${room})`)
}

// The front table is queried for many substrings, so store seven check bits.
// The rest get one verified probe per query. Keep the two inventories disjoint.
const index = option("index", process.argv.some(a => a.startsWith("out=")) ? "" : join(dir, "index.bin"))
const supplied = index ? null : readFileSync(join(dir, "index.bin"))
if (supplied && supplied.readUInt32LE(0) !== PR28_MAGIC) {
  // The join builder can replace only the supplemental file in a restored
  // archive. Its existing front index has a different size and inventory.
  encode(out, budget - compressedSize(supplied), 0)
} else if (supplied) {
  // Match the supplied PR28 front table's exact raw room and check bits so the
  // supplemental inventory stays disjoint even for non-default front budgets.
  const frontRoom = supplied.length + 31
  const frontBudget = Math.max(frontRoom, compressedSize(supplied))
  encode("", frontRoom, supplied.readUInt32LE(8))
  encode(out, budget - frontBudget, 0)
} else {
  const front = Math.floor(budget / 6)
  encode(index, front, 7)
  encode(out, budget - front, 0)
}
