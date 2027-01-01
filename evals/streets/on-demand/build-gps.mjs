import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { brotliCompressSync, zstdCompressSync } from "node:zlib"
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads"
import { atlas, dictionary } from "./atlas.mjs"
import { pack } from "../columns.mjs"

const output = "datasets/v6/build"
const stride = 2048
const capacity = 8192

function sharedColumns() {
  const { points } = atlas()
  const columns = Array.from({ length: 7 }, () => new Int32Array(new SharedArrayBuffer(points.count * 4)))
  for (let i = 0; i < points.length; i++) {
    const page = points.get(i)
    columns.forEach((col, j) => col.set(page[j].subarray(0, points.count - i * 1024), i * 1024))
  }
  points.close()
  return columns
}

// Alternate longitude and latitude bisections. Include every point within
// 100 m of each split on both sides. Keep the atlas order for distance ties.
function* partition([x, y]) {
  const ids = new Uint32Array(x.length)
  const pads = new Uint32Array(81)
  for (let i = 0; i < pads.length; i++) pads[i] = Math.ceil(9000 / Math.cos((i + 1) * Math.PI / 180))
  for (let i = 0; i < x.length; i++) {
    // No atlas point is near a pole or the antimeridian. Check this before
    // using a rectangular halo instead of a wrapped spherical window.
    if (Math.abs(y[i]) >= 800000000 || Math.abs(x[i]) >= 1799000000) throw Error("Unsupported atlas extent")
    ids[i] = i
  }
  function* split(rows, west, east, south, north, depth) {
    if (rows.length <= capacity || depth === 32) {
      yield rows
      return
    }
    yield null
    const latitude = depth % 2
    const mid = latitude ? (south + north) / 2 : (west + east) / 2
    const lower = new Uint32Array(rows.length)
    const upper = new Uint32Array(rows.length)
    let a = 0, b = 0
    for (let i = 0; i < rows.length; i++) {
      const id = rows[i]
      const point = latitude ? y[id] : x[id]
      const pad = latitude ? 9000 : pads[Math.floor(Math.abs(y[id]) / 1e7)]
      if (point <= mid + pad) lower[a++] = id
      if (point >= mid - pad) upper[b++] = id
    }
    yield* split(lower.subarray(0, a), west, latitude ? east : mid, south, latitude ? mid : north, depth + 1)
    yield* split(upper.subarray(0, b), latitude ? west : mid, east, latitude ? mid : south, north, depth + 1)
  }
  yield* split(ids, -1800000000, 1800000000, -900000000, 900000000, 0)
}

function encode(rows, columns, dictionaries) {
  const [x, y, , , , , flags] = columns
  const labels = dictionaries.map((dict, j) => {
    const ids = new Set()
    for (let i = 0; i < rows.length; i++) ids.add(columns[j + 2][rows[i]])
    const sorted = [...ids].sort((a, b) => a - b)
    return { ids: new Map(sorted.map((id, i) => [id, i])), values: sorted.map(id => dict[id]) }
  })
  const header = Buffer.alloc(4 + 2 * Math.ceil(rows.length / 1024))
  header.writeUInt32LE(rows.length)
  const pages = []
  const page = Array.from({ length: 7 }, () => new Int32Array(1024))
  for (let start = 0; start < rows.length; start += 1024) {
    for (let i = 0; i < 1024; i++) {
      const id = rows[Math.min(start + i, rows.length - 1)]
      const u = Math.floor(x[id] / 125)
      const v = Math.floor(y[id] / 125)
      page[0][i] = u
      page[1][i] = v
      const residue = (x[id] - u * 125) + (y[id] - v * 125) * 125
      page[6][i] = flags[id] + (residue === 62 * 126 ? 0 : 4 * (residue + 1))
      for (let j = 0; j < 4; j++) page[j + 2][i] = labels[j].ids.get(columns[j + 2][id])
    }
    const packed = pack(page)
    header.writeUInt16LE(packed.length, 4 + pages.length * 2)
    pages.push(packed)
  }
  const names = zstdCompressSync(JSON.stringify(labels.map(l => l.values)))
  return Buffer.concat([header, ...pages, names])
}

if (!isMainThread) {
  const dictionaries = ["street", "number", "city", "postcode"].map(dictionary)
  parentPort.on("message", batch => {
    const blocks = batch.map(rows => rows?.length ? encode(rows, workerData, dictionaries) : rows)
    parentPort.postMessage(blocks)
  })
} else {
  mkdirSync(output, { recursive: true })
  const columns = sharedColumns()
  const workers = Array.from({ length: 6 }, () => new Worker(new URL(import.meta.url), { workerData: columns }))
  const tree = []
  const files = []
  let chunks = [], size = 0, total = 0
  function flush() {
    const bytes = Buffer.concat(chunks)
    const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 16)
    const path = output + "/gps-" + digest + ".bin"
    writeFileSync(path, bytes)
    files.push([total, digest])
    total += size
    chunks = []
    size = 0
    console.log(path, bytes.length)
  }
  function append(block) {
    if (!block) return tree.push(0)
    const units = Math.ceil(block.length / stride)
    if (units * stride > 128000) throw Error("Oversized GPS block: " + block.length)
    tree.push(units + 1)
    if (!units) return
    if (size + units * stride >= 400000000) flush()
    chunks.push(block, Buffer.alloc(units * stride - block.length))
    size += units * stride
  }
  const queue = []
  async function dispatch(batch) {
    if (queue.length === workers.length) (await queue.shift()).forEach(append)
    const worker = workers.shift()
    workers.push(worker)
    queue.push(new Promise(resolve => worker.once("message", resolve)))
    worker.postMessage(batch)
  }
  let batch = []
  for (const rows of partition(columns)) {
    batch.push(rows?.slice() ?? null)
    if (batch.length === 256) {
      await dispatch(batch)
      batch = []
    }
  }
  if (batch.length) await dispatch(batch)
  for (const task of queue) (await task).forEach(append)
  for (const worker of workers) await worker.terminate()
  flush()
  // Store nodes by depth to compress neighboring splits together. Blocks
  // remain in traversal order so each file can be written as it fills.
  const levels = []
  function visit(i, depth) {
    levels[depth] ??= []
    levels[depth].push(tree[i])
    return tree[i] ? i + 1 : visit(visit(i + 1, depth + 1), depth + 1)
  }
  visit(0, 0)
  const data = brotliCompressSync(Buffer.from(levels.flat()))
  writeFileSync(output + "/gps.br", data)
  console.log({ total, nodes: tree.length, bytes: data.length, files })
}
