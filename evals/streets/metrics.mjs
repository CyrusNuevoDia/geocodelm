// Pool the raw counts and independently average the city rates. A city with
// no eligible requests stays in the inventory but has no rate to average.
import assert from "node:assert/strict"
import { readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { root } from "./data.mjs"
import { variants } from "./matrix.mjs"

import { fileHash, hash, json, save } from "./identity.mjs"
export { fileHash, hash, json, save }

const extension = (part) => part === "sparse" || part === "additional"
const directory = (part) => (extension(part) ? join(root, "extra") : root)
export function roster(part) {
  const more = extension(part)
  const file = join(directory(part), "panel.json")
  assert.equal(
    fileHash(file),
    more
      ? "c4cfa427845a9f6b4f2e7bbb1c47c2665eb74121031fc177038c16fcc28a45eb"
      : "f605964ad482f77a56a5fc9560d1ca52d1ca5c66f5abddcb520cea31cb3677f7",
  )
  return json(file)
}

function sum(rows, value) {
  return rows.reduce((s, r) => s + value(r), 0)
}
function distribution(values) {
  const v = [...values].sort((a, b) => a - b)
  const mid = v.length >> 1
  return {
    total: sum(v, (x) => x),
    median: (v[mid] + v[mid - 1 + (v.length % 2)]) / 2,
    p95: v[Math.ceil(v.length * 0.95) - 1],
    max: v.at(-1),
  }
}

export function verifySources(part) {
  const dir = directory(part),
    cities = roster(part)
  const counts = {}
  for (const layer of extension(part) ? ["reg", "photon", "audit"] : ["reg", "old", "osm", "photon", "audit"]) {
    const base = join(dir, "records", layer)
    const { stats, cities: files } = json(join(base, "manifest.json"))
    assert.equal(Object.keys(files).length, cities.length)
    let total = 0
    for (const c of cities) {
      const [n, sha] = files[c.id]
      const path = join(base, c.id + ".tsv")
      assert.equal(fileHash(path, n), sha, path)
      if (layer === "audit" || layer === "osm") assert.equal(n, c.osmComplete)
      if (layer === "reg") assert.equal(n, c.regComplete)
      total += n
    }
    assert.equal(stats.input, stats.missing + stats.complete)
    assert.equal(total, stats.rows)
    assert.equal(total, stats.complete - (stats.rangePoints ?? 0) - (stats.localityAliases ?? 0))
    counts[layer] = stats
  }
  return counts
}

const manifests = new Map()
function manifest(split, layer) {
  const path = join(directory(split), "records", layer, "manifest.json")
  if (!manifests.has(path)) manifests.set(path, json(path))
  return manifests.get(path)
}

const inputs = ["data", "codec", "names", "positions", "coarse", "search", "reverse", "bench", "identity", "match"]
const code = hash(Buffer.concat(inputs.map((name) => readFileSync(new URL(name + ".mjs", import.meta.url)))))
const sections = ["all", "seen", "unseen", "fresh"]
function checkRun(dir, city, config) {
  const path = join(dir, city.id + ".json")
  const row = json(path)
  for (const key of ["id", "cc", "name", "split"]) assert.equal(row[key], city[key], path)
  assert.equal(row.n, city.osmComplete, path)
  assert.deepEqual(row.config, config, path)
  assert.equal(row.sourceDigest, code, path)
  const layers = { reg: ["reg"], archive: ["reg", "old"], photon: ["photon"], fusion: ["reg", "photon"] }[
    config.profile
  ]
  const expected = Object.fromEntries(
    [...layers, config.layer].map((k) => [k, manifest(city.split, k).cities[city.id][1]]),
  )
  assert.deepEqual(row.inputSHA256, expected, path)
  assert.equal(row.format, hash(JSON.stringify([row.config, code, expected])), path)
  assert.equal(row.runs.map((r) => r.radius).join(","), config.radii, path)
  assert(row.unavoidable >= 0 && row.unavoidable <= row.n, path)
  for (const r of row.runs) {
    const file = join(dir, String(r.radius), city.id + ".gca")
    assert.equal(statSync(file).size, r.bytes, file)
    assert.equal(fileHash(file), r.sha256, file)
    assert(r.maxError >= 0 && r.maxError <= r.radius, file)
    assert.equal(r.all.n, row.n, file)
    assert(r.all.forward + row.unavoidable <= row.n, file)
    for (const kind of sections) {
      const s = r[kind]
      for (const [key, count] of Object.entries(s)) {
        assert(Number.isInteger(count) && count >= 0 && count <= s.n, file)
        if (kind !== "all") assert(count <= r.all[key], file)
        else if (config.layer === "audit") assert.equal(count, r.seen[key] + r.unseen[key], file)
      }
      assert(s.raw <= s.strict && s.strict <= s.forward && s.forward <= s.point && s.point + s.empty <= s.n, file)
      assert(s.top5 >= s.forward && s.sureHits <= s.sure && s.noisySureHits <= s.noisySure, file)
      assert(s.reverse + s.revEmpty <= s.n && s.noisy + s.noisyEmpty <= s.n, file)
    }
  }
  return row
}

function scores(rows) {
  const active = rows.filter((r) => r.n)
  const n = sum(active, (r) => r.n)
  const result = { n, cities: active.length }
  if (!n) return result
  for (const key of Object.keys(active[0])) {
    if (key === "n") continue
    const num = sum(active, (r) => r[key])
    result[key] = { num, pooled: num / n, mean: sum(active, (r) => r[key] / r.n) / active.length }
  }
  for (const [key, hits, exposed] of [
    ["confident", "sureHits", "sure"],
    ["noisyConfident", "noisySureHits", "noisySure"],
    ["providedPostal", "postalHits", "postal"],
  ]) {
    const subset = active.filter((r) => r[exposed])
    if (subset.length)
      result[key] = {
        num: result[hits].num,
        n: result[exposed].num,
        cities: subset.length,
        pooled: result[hits].num / result[exposed].num,
        mean: sum(subset, (r) => r[hits] / r[exposed]) / subset.length,
      }
  }
  return result
}

export const pass = (r) => r.all.n > 0 && 100 * r.all.forward >= 95 * r.all.n
export const target = (s) => s.pooled >= 0.95 && s.mean >= 0.95
function summarize(rows, i) {
  const runs = rows.map((r) => r.runs[i])
  const usable = runs.filter((r) => r.all.n)
  const fit = usable.filter((r) => r.bytes <= 1_000_000)
  const maximum = runs.reduce((a, b) => (a.bytes > b.bytes ? a : b))
  const city = rows[runs.indexOf(maximum)]
  const groups = Object.fromEntries(sections.map((key) => [key, scores(runs.map((r) => r[key]))]))
  return {
    radius: runs[0].radius,
    bytes: distribution(runs.map((r) => r.bytes)),
    maximum: { id: city.id, name: city.name, cc: city.cc },
    maxError: Math.max(...runs.map((r) => r.maxError)),
    records: sum(rows, (c) => c.records),
    pass: usable.filter(pass).length,
    fit: fit.length,
    both: fit.filter(pass).length,
    fit32KB: usable.filter((r) => r.bytes <= 32000).length,
    fit32KiB: usable.filter((r) => r.bytes <= 32768).length,
    both32KB: usable.filter((r) => pass(r) && r.bytes <= 32000).length,
    twoWay32KB: usable.filter((r) => pass(r) && r.bytes <= 32000 && 100 * r.all.reverse >= 95 * r.all.n).length,
    missing: rows.filter((r) => !r.records).length,
    ...groups,
  }
}
function configFor(name, profile, radii) {
  const compact = name === "small" || (name === "confirm" && profile === "photon")
  return {
    run: name,
    profile,
    radii,
    save: radii,
    layer: name === "control" ? "osm" : "audit",
    match: "./match.mjs",
    compact,
    quality: "11",
  }
}

function tableRow(city, r) {
  const n = r.all.n
  const rates = [
    "forward",
    "strict",
    "raw",
    "reverse",
    "nearest",
    "street",
    "noisy",
    "noisyNear",
    "noisyStreet",
    "top5",
    "withPostal",
  ]
  return {
    id: city.id,
    cc: city.cc,
    city: city.name,
    split: city.split,
    n,
    records: city.records,
    unavoidable: city.unavoidable,
    bytes: r.bytes,
    pass: !n ? "untested" : !pass(r) ? "accuracy" : r.bytes > 1e6 ? "size" : "yes",
    ...Object.fromEntries(rates.map((k) => [k, n ? (r.all[k] / n).toFixed(7) : ""])),
    unseen: r.unseen.n,
    unseenRight: r.unseen.forward,
    seen: r.seen.n,
    seenRight: r.seen.forward,
    forwardRight: r.all.forward,
    reverseRight: r.all.reverse,
    empty: r.all.empty,
    fileSHA256: r.sha256,
  }
}

export function csv(path, rows) {
  const escape = (s) => (typeof s === "string" ? '"' + s.replaceAll('"', '""') + '"' : s)
  const columns = Object.keys(rows[0])
  writeFileSync(
    path,
    [columns.join(","), ...rows.map((row) => columns.map((k) => escape(row[k])).join(","))].join("\n") + "\n",
  )
}

export function cohort(part, output, gate = false) {
  const extra = extension(part)
  const cities = roster(part).filter((c) =>
    part === "full" ? ["pilot", "expansion"].includes(c.split) : c.split === part,
  )
  assert.equal(cities.length, { pilot: 100, full: 1000, additional: 2522, sparse: 3922 }[part])
  const definitions = extra
    ? [
        ["confirm", "fusion", "2"],
        ["confirm", "photon", "2,99"],
      ]
    : gate
      ? variants.slice(0, 1)
      : variants
  const results = {}
  const primary = extra ? "confirm/fusion" : "joint/fusion"
  let collisions, rowsByCity
  for (const [name, profile, radii] of definitions) {
    const config = configFor(name, profile, radii)
    const dir = join(directory(part), "runs", name, profile)
    const rows = cities.map((city) => checkRun(dir, city, config))
    const key = name + "/" + profile
    if (key === primary) {
      rowsByCity = rows.map((row) =>
        tableRow(
          row,
          row.runs.find((r) => r.radius === 2),
        ),
      )
      collisions = rows.map((row) => row.unavoidable)
    } else
      assert.deepEqual(
        rows.map((row) => row.unavoidable),
        collisions,
        key,
      )
    results[key] = rows[0].runs.map((r, i) => summarize(rows, i))
    for (let i = 0; i < rows.length; i++) {
      for (const r of rows[i].runs) {
        const prefix = key + "/" + r.radius
        const dst = rowsByCity[i]
        dst[prefix + "/bytes"] = r.bytes
        dst[prefix + "/forward"] = r.all.forward
        dst[prefix + "/reverse"] = r.all.reverse
      }
    }
  }
  const base = results[primary].find((r) => r.radius === 2)
  const n = sum(cities, (c) => c.osmComplete)
  assert.equal(base.all.n, n)
  const summary = {
    part,
    sourceDigest: code,
    areas: cities.length,
    countries: new Set(cities.map((c) => c.cc)).size,
    raw: sum(cities, (c) => c.osmAll),
    n,
    regAll: sum(cities, (c) => c.regAll),
    regComplete: sum(cities, (c) => c.regComplete),
    unavoidable: sum(collisions, (x) => x),
    results,
  }
  if (!gate) {
    csv(join(output, part + ".csv"), rowsByCity)
    save(join(output, part + ".json"), summary)
  }
  console.log(
    part,
    base.all.forward.num + "/" + n,
    base.all.forward.pooled,
    base.all.forward.mean,
    base.both + " within budget",
  )
  return summary
}
