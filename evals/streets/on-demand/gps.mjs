import { tree } from "./gps-tree.mjs"
import { zstdDecompressSync } from "node:zlib"
import { openSpatial } from "../../../datasets/v6/reader/street.mjs"
import { pages } from "./tiles.mjs"

const files = [[0, "8011ab1ecfe915df"], [399990784, "2b0bebb0c25fce57"], [799973376, "f70a41d2976acd9e"]]
const stride = 2048
// A zero splits a rectangle. Other values store the number of units plus
// one, so empty cells can resolve without a request.
const index = new Uint32Array(tree.length)
let next = 1
for (let i = 0; i < tree.length; i++) {
  if (tree[i]) continue
  index[i] = next
  next += 2
}
function offsets(i, offset) {
  if (!tree[i]) return offsets(index[i] + 1, offsets(index[i], offset))
  index[i] = offset
  return offset + (tree[i] - 1) * stride
}
offsets(0, 0)

function locate(lat, lon) {
  const coords = [lon * 1e7, lat * 1e7]
  const lower = [-1800000000, -900000000]
  const upper = [1800000000, 900000000]
  let i = 0, axis = 0
  while (!tree[i]) {
    const mid = (lower[axis] + upper[axis]) / 2
    if (coords[axis] < mid) {
      upper[axis] = mid
      i = index[i]
    } else {
      lower[axis] = mid
      i = index[i] + 1
    }
    axis ^= 1
  }
  return i
}

function decode(bytes) {
  const count = bytes.readUInt32LE(0)
  const n = Math.ceil(count / 1024)
  if (!n || n > 65536 || n > bytes.length / 2) throw Error("Invalid GPS leaf")
  const starts = [4 + 2 * n]
  for (let i = 0; i < n; i++) starts.push(starts[i] + bytes.readUInt16LE(4 + i * 2))
  return { count, starts, bytes }
}

export function gps(download, context) {
  const block = pages(32, context, async i => {
    const [base, digest] = files.findLast(([start]) => start <= index[i])
    const range = { offset: index[i] - base, length: (tree[i] - 1) * stride }
    return Buffer.from(await download("v6/houses/gps-" + digest + ".bin", range))
  }, 1 << 20)

  // Each leaf has a 100 m halo. Reuse one scorer and its bounded point
  // cache across leaves. Cycle through page IDs well beyond the scorer’s
  // 64-page FIFO so a new leaf cannot hit a previous leaf’s coordinates.
  let leaf, first, labels, cursor = 0
  const world = openSpatial({
    begin: () => first,
    end: () => first + leaf.starts.length - 1,
    read(id) {
      const i = id - first
      return leaf.bytes.subarray(leaf.starts[i], leaf.starts[i + 1])
    },
    names(_, ...ids) {
      labels ??= JSON.parse(zstdDecompressSync(leaf.bytes.subarray(leaf.starts.at(-1)), { maxOutputLength: 8 << 20 }))
      return ids.map((id, j) => labels[j][id])
    },
    close() {},
  })
  return (lat, lon, limit = 1) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    const i = locate(lat, lon)
    if (tree[i] === 1) return []
    const bytes = block(i)
    if (leaf?.bytes !== bytes) {
      leaf = decode(bytes)
      first = cursor
      cursor = (first + leaf.starts.length - 1) % 65536
      world.coords.count = first * 1024 + leaf.count
      labels = undefined
    }
    return world.reverse(lon, lat, limit)
  }
}
