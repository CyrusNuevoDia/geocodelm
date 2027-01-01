import { readFileSync } from "node:fs"
import { brotliDecompressSync, zstdDecompressSync } from "node:zlib"
import { openSpatial } from "../../../datasets/v6/reader/street.mjs"
import { pages } from "./tiles.mjs"

const files = [[0, "8011ab1ecfe915df"], [399990784, "2b0bebb0c25fce57"], [799973376, "f70a41d2976acd9e"]]
const stride = 2048
// A zero splits a rectangle. Other values store the number of units plus
// one, so empty cells can resolve without a request.
const tree = brotliDecompressSync(readFileSync(new URL("../../../datasets/v6/reader/gps.br", import.meta.url)))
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
  const starts = [4 + 2 * n]
  for (let i = 0; i < n; i++) starts.push(starts[i] + bytes.readUInt16LE(4 + i * 2))
  const labels = JSON.parse(zstdDecompressSync(bytes.subarray(starts[n]), { maxOutputLength: 8 << 20 }))
  // Each leaf contains the complete 100 m halo, so the existing scorer
  // can search every page in the leaf without consulting adjacent leaves.
  return openSpatial({
    count,
    begin: () => 0,
    end: () => n,
    read: i => bytes.subarray(starts[i], starts[i + 1]),
    names: (_, ...ids) => ids.map((id, j) => labels[j][id]),
    close() {},
  })
}

export function gps(download, context) {
  const block = pages(32, context, async i => {
    const [base, digest] = files.findLast(([start]) => start <= index[i])
    const range = { offset: index[i] - base, length: (tree[i] - 1) * stride }
    return decode(Buffer.from(await download("v6/houses/gps-" + digest + ".bin", range)))
  })
  return (lat, lon, limit = 1) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    const i = locate(lat, lon)
    return tree[i] === 1 ? [] : block(i).reverse(lon, lat, limit)
  }
}
