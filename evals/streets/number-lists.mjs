import assert from "node:assert/strict"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { root } from "./data.mjs"
import { hash, fileHash, save, serviceIdentity } from "./identity.mjs"
import { numberKey, plain } from "./names.mjs"
import { openGeocoder } from "./query.mjs"

// The Photon export splits lists of numbers into separate records.
// Only accept a list when every number occurs at the same entrance.
function* lists(input) {
  input = input.replaceAll("，", ",")
  const split = input.lastIndexOf(",")
  if (split < 0) return
  const city = input.slice(split + 1).trim()
  const fields = input
    .slice(0, split)
    .trim()
    .split(/[,;；]/u)
    .map((s) => s.trim())
  if (!city || fields.length < 2 || fields.length > 64 || fields.some((s) => !s)) return
  const suffix = fields[0].match(/^(.+)\s+(\p{N}[\p{N}\p{L}./-]*)$/u)
  if (suffix) yield { street: suffix[1], numbers: [suffix[2], ...fields.slice(1)], city }
  const prefix = fields.at(-1).match(/^(\p{N}[\p{N}\p{L}./-]*)\s+(.+)$/u)
  if (prefix && /^\p{N}/u.test(fields[0]))
    yield { street: prefix[2], numbers: [...fields.slice(0, -1), prefix[1]], city }
}

export function searchNumbers(geo, input, limit = 5) {
  const direct = geo.search(input, limit)
  if (direct.length || limit <= 0) return direct
  for (const { street, numbers, city } of lists(input)) {
    const wanted = numbers.map((n) => numberKey("", n))
    if (wanted.some((n) => !n) || new Set(wanted).size !== numbers.length) continue
    const anchors = geo.search(street + " " + numbers[0] + ", " + city, 5)
    for (const p of anchors) {
      if (!p.number || !p.street || numberKey("", p.number) !== wanted[0] || plain(p.street) !== plain(street))
        continue
      const at = geo.reverse(p.lon, p.lat, Infinity, 0.01)
      const home = at.filter(
        (q) =>
          q.lon === p.lon &&
          q.lat === p.lat &&
          q.street === p.street &&
          q.city === p.city &&
          q.postcode === p.postcode,
      )
      const found = wanted.map((key) => home.find((q) => numberKey("", q.number) === key))
      if (found.every(Boolean)) return found.slice(0, limit).map(({ distance, ...q }) => q)
    }
  }
  return []
}

// Re-run both endpoints from masked inputs, keeping the ordinary E7 run
// intact as a control. Scoring uses the original external judge.
if (import.meta.main) {
  const source = "photon-261220-e7"
  const world = join(root, source + "-atlas")
  const towns = join(root, "towns")
  const input = join(root, "rivals/blind")
  const control = join(root, "rivals", source)
  const out = join(root, "rivals/number-lists")
  mkdirSync(out, { recursive: true })
  const receipt = {
    ...serviceIdentity(world, towns),
    extensionSHA256: fileHash(new URL(import.meta.url)),
    extraResponses: 0,
  }
  const geo = openGeocoder(world, towns)
  try {
    for (const direction of ["forward", "reverse"]) {
      const file = direction + ".jsonl"
      const raw = readFileSync(join(input, file))
      const cases = raw.toString("utf8").trimEnd().split("\n").map(JSON.parse)
      const baseline = readFileSync(join(control, file), "utf8").trimEnd().split("\n").map(JSON.parse)
      assert.equal(cases.length, baseline.length)
      const result = cases
        .map(({ id, q, lon, lat }, i) => {
          const hits = direction === "forward" ? searchNumbers(geo, q) : geo.reverse(lon, lat)
          const earlier = baseline[i]
          assert.equal(earlier.id, id)
          assert(!earlier.error)
          if (direction === "forward" && !earlier.hits.length && hits.length) receipt.extraResponses++
          else assert.deepEqual(hits, earlier.hits)
          return JSON.stringify({ id, hits }) + "\n"
        })
        .join("")
      writeFileSync(join(out, file), result)
      receipt[direction] = { n: cases.length, inputSHA256: hash(raw), outputSHA256: hash(result) }
    }
  } finally {
    geo.close()
  }
  save(join(out, "receipt.json"), receipt)
  console.log(receipt)
}
