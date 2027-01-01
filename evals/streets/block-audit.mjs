import assert from "node:assert/strict"
import { closeSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { root } from "./data.mjs"
import { fileHash, hash, json, save } from "./identity.mjs"
import { blockIdentity } from "./block-build.mjs"
import { lookupAddress } from "./by-name.mjs"
import { bandFile, budget, depth, entry, height, openBlock, ranges, readBlock, step, width } from "./blocks.mjs"

const folder = join(root, "blocks")
const report = join(root, "reports/blocks.json")

// Walk the saved directory, including empty entries, independently of the builder.
// Re-read each slot through the same six-byte range protocol as an empty client.
function auditBand(band, file, meta) {
  const buf = readFileSync(file)
  const read = (i) => ({ offset: buf.readUInt32LE(i), length: buf.readUInt16LE(i + 4) })
  const spans = [],
    leaves = new Map()
  let records = 0,
    owned = 0,
    maxCold = entry,
    maxRequests = 1,
    directory = 0
  function verify(x, y, offset, size, level) {
    const iter = ranges(x, y)
    let next = iter.next(),
      n = 0
    while (!next.done) {
      const part = next.value
      if (part.file !== bandFile(band)) throw Error("Wrong latitude strip")
      if (part.length !== entry) {
        if (part.offset !== offset || part.length !== size) throw Error("Wrong leaf")
      } else n++
      next = iter.next(buf.subarray(part.offset, part.offset + part.length))
    }
    if (n !== level || (next.value?.length ?? 0) !== size) throw Error("Wrong range count")
    assert(level * entry + size <= budget)
  }
  function visit(start, west, south, interval, level) {
    assert(level <= depth)
    const cols = level === 1 ? width : 4,
      lines = level === 1 ? 1 : 4,
      reserved = entry * cols * lines
    directory += reserved
    spans.push([start, reserved])
    for (let j = 0; j < lines; j++)
      for (let i = 0; i < cols; i++) {
        const x = west + i * interval,
          y = south + j * interval
        const { offset, length } = read(start + (i + cols * j) * entry)
        if (!length && offset) {
          visit(offset, x, y, interval / 4, level + 1)
          continue
        }
        verify(x + interval / 2, y + interval / 2, offset, length, level)
        if (!length) continue
        let row = leaves.get(offset)
        if (!row) {
          const a = openBlock(buf.subarray(offset, offset + length))
          records += a.count
          for (let k = 0; k < a.count; k++) {
            const p = a.get(k)
            if (a.covers(p.lon, p.lat)) owned++
          }
          spans.push([offset, length])
          row = { box: a.box, length, area: 0 }
          leaves.set(offset, row)
        }
        const [l, b, w] = row.box
        assert(row.length === length && l <= x && x + interval <= l + w && b <= y && y + interval <= b + w)
        row.area += interval ** 2
        maxCold = Math.max(maxCold, level * entry + length)
        maxRequests = Math.max(maxRequests, level + 1)
      }
  }
  visit(0, -180, band * step - 90, step, 1)
  for (const item of leaves.values()) assert.equal(item.area, item.box[2] ** 2)
  let end = 0
  for (const [start, size] of spans.sort((a, b) => a[0] - b[0])) {
    assert.equal(start, end)
    end += size
  }
  for (const [key, v] of Object.entries({
    dir: directory,
    bytes: end,
    records,
    owned,
    leaves: leaves.size,
    maxCold,
    maxRequests,
  }))
    assert.equal(meta[key], v, key)
}

function inventory(scan) {
  const { signature, inputs } = blockIdentity(root)
  const total = { bytes: 0, dir: 0, owned: 0, records: 0, leaves: 0 }
  const sums = {},
    digests = []
  let maxCold = 0,
    maxRequests = 0
  for (let band = 0; band < height; band++) {
    const path = join(folder, bandFile(band))
    const row = json(path + ".json")
    assert.equal(row.signature, signature)
    assert.equal(row.band, band)
    assert.equal(row.bytes, statSync(path).size)
    assert.equal(row.sha256, fileHash(path))
    digests.push(row.sha256)
    if (scan) auditBand(band, path, row)
    for (const k of Object.keys(total)) total[k] += row[k]
    for (const [key, n] of Object.entries(row.counts)) sums[key] = (sums[key] ?? 0) + n
    maxCold = Math.max(maxCold, row.maxCold)
    maxRequests = Math.max(maxRequests, row.maxRequests)
    if (scan && band % 50 === 49) console.log("Verified strips", band + 1, total.owned)
  }
  const expected = { osm: json(join(root, "atlas/world.json")).counts.points }
  for (const [cc, data] of Object.entries(json(join(root, "national/catalog.json")))) expected[cc] = data.points
  assert.deepEqual(sums, expected)
  assert.equal(
    total.owned,
    Object.values(expected).reduce((a, b) => a + b, 0),
  )
  assert(maxCold <= budget && maxRequests <= depth + 1)
  return { signature, inputs, ...total, maxCold, maxRequests, strips: height, sha256: hash(digests.join("")) }
}

function distribution(list) {
  list.sort((a, b) => a - b)
  const quantile = (p) => list[Math.ceil(p * list.length) - 1]
  return {
    p50: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    max: list.at(-1),
    mean: list.reduce((a, b) => a + b, 0) / list.length,
  }
}

const tests = {
  public: ["rivals/blind", ["rivals/geocodelm"]],
  future: ["fresh", ["fresh/osm", "fresh/augmented"]],
  prospective: ["prospective", ["prospective/osm", "prospective/augmented"]],
}
function trial(name, check) {
  const [input, models] = tests[name]
  const inFile = join(root, input, "reverse.jsonl")
  const digest = fileHash(inFile)
  const expected = models.map((dir) => {
    const path = join(root, dir, "reverse.jsonl")
    const timing = json(join(root, dir, "timing.json")).reverse
    assert.equal(timing.inputSHA256, digest)
    assert.equal(timing.outputSHA256, fileHash(path, timing.n))
    return timing.outputSHA256
  })
  const n =
    name === "public"
      ? 6000
      : name === "future"
        ? 165821
        : json(join(root, models[0], "scores.json")).source.usable
  if (check) {
    assert.equal(check.n, n)
    assert.equal(check.inputSHA256, digest)
    assert.deepEqual(check.answers, expected)
    assert.equal(check.comparisons, n * models.length)
    assert(check.bytes.max <= budget && check.requests.max <= depth + 1)
    return
  }
  const read = (path) => readFileSync(path, "utf8").trimEnd().split("\n")
  const lines = read(inFile),
    answers = models.map((dir) => read(join(root, dir, "reverse.jsonl")))
  assert.equal(lines.length, n)
  const bytes = [],
    requests = [],
    ms = []
  let comparisons = 0,
    served = 0
  for (let i = 0; i < n; i++) {
    const { lon, lat, id } = JSON.parse(lines[i])
    const start = performance.now()
    const r = readBlock(folder, lon, lat)
    const block = r.data && openBlock(r.data)
    const outputs = models.map((_, j) => (block ? block.reverse(lon, lat, j === 0) : []))
    ms.push(performance.now() - start)
    if (block) served++
    bytes.push(r.bytes)
    requests.push(r.count)
    for (let j = 0; j < models.length; j++) {
      const ref = JSON.parse(answers[j][i])
      assert.equal(ref.id, id)
      assert(!ref.error)
      assert.deepEqual(outputs[j], ref.hits, id)
      comparisons++
    }
  }
  return {
    n,
    served,
    comparisons,
    inputSHA256: digest,
    answers: expected,
    bytes: distribution(bytes),
    requests: distribution(requests),
    elapsedMS: distribution(ms),
  }
}

// Feed only free text to the forward lookup. The scorer consumes the
// predictions separately, including requests which didn't select a block.
function forward(name, check) {
  const input = join(root, tests[name][0], "forward.jsonl")
  const output = join(root, "reports", "address-" + name + ".jsonl")
  const raw = readFileSync(input)
  const requests = raw.toString("utf8").trimEnd().split("\n")
  if (check) {
    assert.equal(check.n, requests.length)
    assert.equal(check.inputSHA256, hash(raw))
    assert.equal(check.outputSHA256, fileHash(output, requests.length))
    return
  }
  const fd = openSync(output + ".tmp", "w")
  let buffer = ""
  try {
    for (const line of requests) {
      const { id, q } = JSON.parse(line)
      assert(typeof q === "string")
      const start = performance.now()
      const { hits, bytes, count, loaded, reason } = lookupAddress(folder, q)
      const ms = performance.now() - start
      assert(bytes <= budget)
      buffer += JSON.stringify({ id, hits, bytes, count, loaded, reason, ms }) + "\n"
      if (buffer.length >= 1 << 20) {
        writeFileSync(fd, buffer)
        buffer = ""
      }
    }
    if (buffer) writeFileSync(fd, buffer)
  } finally {
    closeSync(fd)
  }
  renameSync(output + ".tmp", output)
  return { n: requests.length, inputSHA256: hash(raw), outputSHA256: fileHash(output, requests.length) }
}

function directory(spatial) {
  const meta = json(join(folder, "names.json"))
  for (const [field, expected] of [
    ["owned", spatial.owned],
    ["blocks", spatial.leaves],
  ])
    assert.equal(meta.counts[field], expected)
  assert.equal(meta.bands, height)
  assert.equal(meta.blocksSHA256, spatial.sha256)
  assert.equal(meta.source, fileHash("datasets/geonames/cities500.txt"))
  let bytes = 0
  for (const file of ["blocks.idx", "streets.idx", "streets.bin", "changes.bin"]) {
    const path = join(folder, file)
    assert.equal(fileHash(path), meta.files[file].sha256)
    assert.equal(statSync(path).size, meta.files[file].bytes)
    bytes += meta.files[file].bytes
  }
  assert.equal(meta.bytes, bytes)
  const files = ["index-names.mjs", "index_names.py", "by-name.mjs"]
  return { ...meta, code: files.map((file) => fileHash(new URL(file, import.meta.url))) }
}

export function checkBlocks(initial = false) {
  const data = json(report)
  assert.deepEqual(data.inventory, inventory(false))
  assert.deepEqual(data.directory, directory(data.inventory))
  for (const name of Object.keys(tests)) {
    if (initial && name === "prospective") continue
    assert(data[name]?.forward)
    trial(name, data[name])
    forward(name, data[name].forward)
  }
  return data
}

if (import.meta.main) {
  const mode = process.argv[2] ?? "all"
  assert(["all", "initial", "extend"].includes(mode))
  const data = mode === "extend" ? checkBlocks(true) : { inventory: inventory(true) }
  data.directory = directory(data.inventory)
  console.log(data.inventory)
  for (const name of Object.keys(tests)) {
    if ((mode === "initial" && name === "prospective") || (mode === "extend" && name !== "prospective")) continue
    data[name] = trial(name)
    data[name].forward = forward(name)
    console.log(name, data[name])
  }
  save(report, data)
}
