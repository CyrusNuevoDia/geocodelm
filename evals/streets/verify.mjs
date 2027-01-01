// Recheck the saved experiment without looking at any individual test answer.
// A failed research target is reported separately from a broken audit trail.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { root } from "./data.mjs"
import { fileHash, hash, json, save, serviceIdentity } from "./identity.mjs"
import { cohort, roster, target, verifySources } from "./metrics.mjs"
import { checkDownloads } from "./catalog.mjs"
import { checkHTTP } from "./http.mjs"
import { checkBlocks } from "./block-audit.mjs"

const output = join(root, "reports")
const read = (path) => json(join(root, path))
const parts = process.argv.slice(2)
const wanted = (part) => !parts.length || parts.includes(part)
const results = {}
const verdicts = {}
const competitors = ["Capillary 0.14.0", "Tachyon 0.2.21", "Photon 1.3.0"]
mkdirSync(output, { recursive: true })
function verdict(label, pass, detail) {
  const status = pass ? "PASS" : "FAIL"
  verdicts[label] = { status, detail }
  console.log(status, label, detail)
}
function run(key, fn) {
  if (!wanted(key)) return
  try {
    results[key] = fn()
    console.log("VERIFIED", key)
  } catch (error) {
    const status = error.code === "ENOENT" ? "UNVERIFIED" : "FAIL"
    console.error(status, key, error.stack)
    results[key] = { status, error: error.message }
    process.exitCode = 1
  }
}

function panels() {
  const all = roster("full").concat(roster("additional"))
  const counts = {}
  for (const city of all) counts[city.split] = (counts[city.split] ?? 0) + 1
  assert.deepEqual(counts, { pilot: 100, tune: 125, expansion: 900, additional: 2522, sparse: 3922 })
  assert.equal(new Set(all.map((c) => c.id)).size, 7569)
  const untested = all.filter((c) => !c.osmComplete)
  assert.equal(untested.length, 515)
  assert(untested.every((c) => c.split === "sparse"))
  const main = all.filter((c) => c.split === "pilot" || c.split === "expansion")
  const levels = {}
  for (const city of main) levels[city.level] = (levels[city.level] ?? 0) + 1
  return { counts, levels, untested: untested.length, uniqueRequests: main.reduce((n, c) => n + c.osmKeys, 0) }
}

function checkCities(part) {
  const summary = cohort(part, output)
  const combined = part === "pilot" || part === "full"
  const primary = summary.results[combined ? "joint/fusion" : "confirm/fusion"].find((r) => r.radius === 2)
  const compact = summary.results[combined ? "small/photon" : "confirm/photon"].find((r) => r.radius === 2)
  for (const [name, run] of Object.entries({ joint: primary, compact })) {
    const a = run.all
    verdict(part + " " + name + " forward", target(a.forward), [
      a.forward.num,
      a.n,
      a.forward.mean,
      run.both,
      run.fit32KB,
    ])
    for (const [metric, base] of [
      ["reverse", "nearest"],
      ["noisy", "noisyNear"],
    ]) {
      const wins = (axis) => a[metric][axis] > a[base][axis]
      verdict(part + " " + name + " " + metric + " vs same-file nearest", wins("mean") && wins("pooled"), [
        a[metric].num,
        a[base].num,
        a.n,
        a[metric].mean,
        a[base].mean,
      ])
    }
  }
  if (combined) {
    const refs = summary.results["control/reg"][0]
    for (const [metric, base] of [
      ["reverse", "nearest"],
      ["noisy", "noisyNear"],
    ]) {
      const wins = (axis) => primary.all[metric][axis] > refs.all[base][axis]
      verdict(part + " " + metric + " vs register nearest", wins("mean") && wins("pooled"), [
        primary.all[metric].num,
        refs.all[base].num,
        refs.all.n,
      ])
    }
  }
  return summary
}

function recommendations(pilot, full) {
  const candidates = []
  for (const [key, runs] of Object.entries(full.results)) {
    if (key.startsWith("control/")) continue
    for (const [i, r] of runs.entries()) {
      const profiles = [pilot, full].map((s) => s.results[key][i])
      if (!profiles.every((r) => target(r.all.forward))) continue
      const joint = profiles.every((r, j) => {
        const ref = (j ? full : pilot).results["joint/fusion"][0].all
        return ["pooled", "mean"].every(
          (axis) =>
            r.all.forward[axis] >= ref.forward[axis] - 0.0001 && r.all.reverse[axis] >= ref.reverse[axis] - 0.001,
        )
      })
      candidates.push({
        key,
        radius: r.radius,
        bytes: r.bytes,
        joint,
        forward: r.all.forward,
        reverse: r.all.reverse,
      })
    }
  }
  const bestFirst = (a, b) =>
    b.forward.pooled - a.forward.pooled || b.forward.mean - a.forward.mean || a.bytes.total - b.bytes.total
  const best = candidates.sort(bestFirst)[0]
  const smallest = candidates.sort((a, b) => a.bytes.total - b.bytes.total)
  return { best, onTier: smallest.find((c) => c.joint), forwardOnly: smallest[0] }
}

function byteSize(dir) {
  let total = 0
  for (const file of readdirSync(dir, { recursive: true })) {
    const entry = statSync(join(dir, file))
    if (entry.isFile()) total += entry.size
  }
  return total
}

function checkWorld() {
  const { audit, meta, searches, reference } = read("world-check/earth/audit.json")
  assert.deepEqual(meta, read("earth/world.json"))
  assert.equal(meta.groups, meta.available)
  assert.equal(meta.groups, 1525)
  assert.equal(reference, "e7")
  assert(meta.adaptive && meta.neighbours && meta.quantum === 125)
  const changes = json("datasets/streets/src/changes/manifest.json")
  assert.equal(fileHash("datasets/streets/src/layercake.parquet"), meta.inputSHA256)
  assert.equal(changes.base_sha256, meta.inputSHA256)
  assert.equal(fileHash("datasets/streets/src/changes/nodes.parquet"), meta.changesSHA256)
  assert.equal(changes.sha256, meta.changesSHA256)
  assert.equal(audit.points, meta.counts.points)
  assert.equal(audit.postings + audit.noStreetOrPlace, audit.points)
  assert.equal(audit.postings - audit.emptyFoldPostings, audit.searchable)
  assert(audit.maxMetres > 0 && audit.maxMetres < 1)
  assert.equal(searches.repeated, 2050)
  for (const source of ["base", "added", "updated"]) {
    const s = searches.results[source]
    assert(s.rows > 0 && s.geo === s.rows && s.sameFirst === s.rows)
  }
  const countries = read("register-check/audit.json")
  const { counts } = countries
  assert.equal(countries.countries, 41)
  assert.equal(countries.shards, 64)
  assert.equal(counts.input, 475287173)
  assert.equal(counts.input - counts.noNumberOrPosition - counts.duplicates, counts.points)
  const reach = read("reach/summary.json")
  const catalog = read("national/catalog.json")
  assert.deepEqual(catalog, read("registers/catalog.json"))
  assert.equal(Object.keys(catalog).length, 41)
  const totals = { points: 0, postings: 0 }
  for (const key of ["osm", ...Object.keys(catalog)]) {
    const reference = key === "osm" ? "earth" : "registers/" + key
    const compressed = key === "osm" ? "atlas" : "national/" + key
    const source = read(reference + "/world.json")
    const { encoding, sha256, ...recovered } = read(compressed + "/world.json")
    assert.deepEqual(recovered, source, key)
    assert.equal(encoding, "rice")
    if (key !== "osm") {
      assert.deepEqual(source.counts, catalog[key])
      for (const field in totals) totals[field] += source.counts[field]
    }
    for (const file of ["postings", "points"]) {
      assert.equal(fileHash(join(root, reference, file + ".bin")), sha256[file].original)
      assert.equal(fileHash(join(root, compressed, file + ".bin")), sha256[file].packed)
    }
    for (const file of readdirSync(join(root, reference))) {
      if (["world.json", "postings.bin", "postings.idx", "points.bin", "points.idx"].includes(file)) continue
      assert.equal(fileHash(join(root, reference, file)), fileHash(join(root, compressed, file)))
    }
    assert.equal(reach.sources[key].pointsSHA256, sha256.points.original)
    assert.equal(reach.sources[key].directorySHA256, fileHash(join(root, reference, "points.idx")))
  }
  for (const key in totals) assert.equal(totals[key], counts[key])
  const towns = read("towns/build.json")
  for (const [file, sha] of Object.entries(towns.sources))
    assert.equal(fileHash(join("datasets/geonames", file + ".txt")), sha)
  assert.equal(reach.cities500SHA256, towns.sources.cities500)
  assert.equal(reach.overall.towns, towns.towns)
  assert.equal(reach.overall.towns, 237941)
  assert.equal(Object.keys(reach.byCountry).length, towns.countries)
  assert.equal(statSync(join(root, "towns/towns.zst")).size, towns.bytes)
  const tests = read("reports/serving.json")
  assert.deepEqual(tests.sample, countries.stats)
  for (const s of [tests.sample.forward, tests.sample.reverse]) assert.equal(s.member, s.queries)
  assert.equal(tests.parity.forward.n, 12000)
  assert.equal(tests.parity.reverse.n, 5818)
  assert(tests.extracts.regions.length >= 4 && tests.extracts.regions.every((r) => r.globalErrorKM < 0.1))
  const disk = tests.extracts.disk
  assert.equal(statSync(join(root, "reports/melbourne.gca")).size, disk.bytes)
  assert(disk.bytes <= 32_000 && disk.reverseMetres > 0 && disk.probes > 0)
  const sizes = Object.fromEntries(
    ["e7", "earth", "atlas", "registers", "national"].map((k) => [k, byteSize(join(root, k))]),
  )
  sizes.towns = towns.bytes
  sizes.core = sizes.atlas + sizes.towns
  sizes.complete = sizes.core + sizes.national
  console.log("Serving bytes", sizes)
  return { audit, counts, reach: reach.overall, sizes, tests }
}

function submission(folder, input, report, n, registers, world = "atlas") {
  const timing = read(folder + "/timing.json")
  const identity = serviceIdentity(
    join(root, world),
    join(root, "towns"),
    registers ? join(root, "national") : undefined,
  )
  for (const key in identity) assert.equal(timing[key], identity[key], key)
  for (const [key, count] of Object.entries(n)) {
    const file = key + ".jsonl"
    const score = timing[key]
    assert.equal(score.errors, 0)
    assert.equal(score.n, count)
    assert.equal(score.inputSHA256, fileHash(join(root, input, file), count))
    assert.equal(score.outputSHA256, fileHash(join(root, folder, file), count))
    assert.equal(report.model_sha256[key], score.outputSHA256)
    assert.equal(report.inputs[key].sha256 ?? report.inputs[key], score.inputSHA256)
    assert(score.p50 > 0 && score.p50 <= score.p95 && score.p95 <= score.p99 && score.p99 <= score.max)
  }
  return timing
}

function score(script, folder, ...args) {
  execFileSync("datasets/streets/.venv/bin/python", [
    "-B",
    "evals/streets/" + script + ".py",
    "score",
    "--model",
    join(root, folder),
    ...args,
  ])
}
function competition() {
  score("rivals", "rivals/geocodelm")
  const report = read("rivals/scores.json")
  assert.equal(report.commit, "465404fc5d2526605c274a747388d5d0e9b80d72")
  const timing = submission("rivals/geocodelm", "rivals/blind", report, { forward: 12000, reverse: 6000 }, false)
  const scores = report.scores
  const ours = scores.geocodelm
  const metrics = [
    ["forward", "address", "house1_norm"],
    ["reverse", "all", "house1_norm"],
    ["forward", "all", "top1"],
    ["forward", "all", "top5"],
  ]
  const hits = metrics.map(([direction, category, key]) => {
    const name = category + "." + key
    const value = ours[direction][category]
    const counts = [value[key]]
    for (const c of competitors) {
      const other = scores[c][direction][category]
      assert.equal(other.n, value.n)
      const { win, loss, both, neither } = report.paired[c][direction][name]
      assert.equal(win + both, value[key])
      assert.equal(loss + both, other[key])
      assert.equal(win + loss + both + neither, value.n)
      counts.push(other[key])
    }
    const pass = counts.slice(1).every((k) => counts[0] > k)
    verdict(direction + " " + name, pass, { counts, n: value.n })
    return pass
  })
  const misses = ours.forward.miss
  assert.equal(misses.n, 364)
  verdict("address lead", hits[0] && hits[1], { falsePositives: misses.false_positives, negatives: misses.n })
  verdict("overall lead", hits.every(Boolean), { falsePositives: misses.false_positives, negatives: misses.n })
  return { scores, timing, paired: report.paired }
}

// Separate sensitivity checks, with no change to the primary submission.
function snapshot(folder, world) {
  const file = folder + "/scores.json"
  score("rivals", folder, "--out", join(root, file))
  const report = read(file)
  const timing = submission(folder, "rivals/blind", report, { forward: 12000, reverse: 6000 }, false, world)
  const current = read("rivals/geocodelm/timing.json")
  assert.equal(timing.modelSHA256, current.modelSHA256)
  for (const direction of ["forward", "reverse"])
    assert.equal(timing[direction].inputSHA256, current[direction].inputSHA256)
  const scores = report.scores.geocodelm
  console.log(folder, scores.forward.address.house1_norm, scores.reverse.all.house1_norm)
  return { timing, scores }
}
function earlier() {
  const before = read("baseline-atlas/world.json")
  const after = read("atlas/world.json")
  for (const field of ["version", "groups", "available", "quantum", "inputSHA256", "encoding"])
    assert.equal(before[field], after[field])
  assert.equal(before.changesSHA256, null)
  assert(after.changesSHA256)
  return snapshot("rivals/earlier", "baseline-atlas")
}
function photon(release, native = false) {
  const name = "photon-" + release + (native ? "-e7" : "")
  const meta = read(name + "-atlas/world.json")
  const base = join("datasets/streets/src", release === "261206" ? "photon" : "photon-" + release)
  const dir = native ? join(base, "e7") : base
  const source = json(join(dir, "projected.json"))
  assert.equal(meta.release, release)
  assert.equal(meta.groups, meta.available)
  assert.equal(meta.groups, readdirSync(dir).filter((file) => file.endsWith(".parquet")).length)
  assert.equal(meta.quantum, read("atlas/world.json").quantum)
  assert(meta.adaptive && meta.neighbours)
  assert.equal(meta.changesSHA256, null)
  assert.equal(meta.inputSHA256, fileHash(join(base, "planet.zst")))
  if (native) {
    const control = read("photon-" + release + "-atlas/world.json")
    assert.equal(meta.inputDecimals, 7)
    assert.equal(meta.inputSHA256, control.inputSHA256)
    assert.deepEqual(meta.counts, control.counts)
  }
  assert.equal(meta.counts.points + meta.counts.noNumberOrPosition, source.rows)
  assert.equal(meta.counts.points, meta.counts.postings + meta.counts.noStreetOrPlace)
  for (const key of ["points", "postings"]) {
    assert.equal(meta.sha256[key].original, fileHash(join(root, name + "-world", key + ".bin")))
    assert.equal(meta.sha256[key].packed, fileHash(join(root, name + "-atlas", key + ".bin")))
  }
  return { counts: meta.counts, ...snapshot("rivals/" + name, name + "-atlas") }
}
function numberLists() {
  const folder = "rivals/number-lists"
  const receipt = read(folder + "/receipt.json")
  const control = read("rivals/photon-261220-e7/timing.json")
  assert.equal(receipt.extensionSHA256, fileHash(new URL("./number-lists.mjs", import.meta.url)))
  for (const key of ["modelSHA256", "dataSHA256", "dataBytes"]) assert.equal(receipt[key], control[key])
  const reportFile = folder + "/scores.json"
  score("rivals", folder, "--out", join(root, reportFile))
  const report = read(reportFile)
  for (const direction of ["forward", "reverse"]) {
    const trial = receipt[direction]
    assert.equal(trial.inputSHA256, control[direction].inputSHA256)
    assert.equal(trial.inputSHA256, report.inputs[direction].sha256)
    assert.equal(trial.outputSHA256, report.model_sha256[direction])
    assert.equal(trial.n, control[direction].n)
  }
  const direct = read("rivals/photon-261220-e7/scores.json").scores.geocodelm
  const results = report.scores.geocodelm
  assert.deepEqual(results.reverse, direct.reverse)
  assert.equal(results.forward.all.empty + receipt.extraResponses, direct.forward.all.empty)
  for (const direction of ["forward", "reverse"]) {
    const group = direction === "forward" ? "address" : "all"
    const counts = ["geocodelm", ...competitors].map((name) => {
      const row = report.scores[name][direction][group]
      assert.equal(row.n, results[direction][group].n)
      return row.house1_norm
    })
    verdict(
      "Supplementary Photon E7 " + direction + " lead",
      counts.slice(1).every((n) => n < counts[0]),
      {
        counts,
        n: results[direction][group].n,
      },
    )
  }
  return { receipt, scores: report.scores, paired: report.paired }
}
function future() {
  const results = {}
  for (const variant of ["osm", "augmented"]) {
    const folder = "fresh/" + variant
    score("fresh", folder)
    const report = read(folder + "/scores.json")
    assert.equal(report.source.start, json("datasets/streets/src/changes/manifest.json").cutoff)
    assert.equal(report.source.usable, 165821)
    const timing = submission(
      folder,
      "fresh",
      report,
      { forward: 165821, reverse: 165821 },
      variant === "augmented",
    )
    results[variant] = { scores: report.scores, timing }
    for (const [k, row] of Object.entries(report.scores)) {
      assert.equal(row.n, 165821)
      verdict(variant + " post-cutoff " + k + " normalized house >=95%", row.house1_norm >= 0.95 * row.n, [
        row.house1_norm,
        row.n,
      ])
    }
  }
  return results
}
function availability() {
  const report = read("fresh/availability.json")
  assert.equal(report.enumeration.n, 165821)
  for (const model of ["osm", "augmented"]) {
    const timing = read("fresh/" + model + "/timing.json")
    const { scores } = read("fresh/" + model + "/scores.json")
    for (const [key, value] of Object.entries(report.enumeration[model])) assert.equal(timing[key], value)
    assert.equal(timing.reverse.inputSHA256, report.enumeration.inputSHA256)
    for (const dir of ["forward", "reverse"]) {
      const ceiling = report.deterministic[model][dir]
      const raw = report.present[model]
      for (const [field, metric] of [
        ["normalized_number", "house1_norm"],
        ["literal_street_and_number", "strict1"],
      ]) {
        assert(
          scores[dir][metric] <= ceiling[field] && ceiling[field] <= raw[field] && raw[field] <= scores[dir].n,
        )
      }
    }
  }
  return report
}

function limits() {
  const report = read("reports/limits.json")
  const full = read("reports/full.json")
  for (const key of ["joint/fusion", "small/photon"]) {
    const row = report[key]
    assert.equal(row.n, full.n)
    assert.equal(row.hits, full.results[key].find((r) => r.radius === 2).all.reverse.num)
    assert.equal(row.supported + row.distant + row.missing, row.n)
    assert.equal(row.ceiling + row.collisions, row.supported)
    assert.equal(row.hits + row.remaining, row.ceiling)
  }
  assert.equal(report.noise.n, full.n)
  assert.equal(report.noise.cities, full.areas)
  assert.deepEqual(
    report.noise.rates.map((r) => r.sigma),
    [2, 5, 10],
  )
  for (const r of report.noise.rates) assert(r.mean > 0 && r.mean <= 1 && r.pooled > 0 && r.pooled <= 1)
  return report
}

function timings() {
  const report = read("reports/latency.json")
  const remaining = new Set(
    ["p50", "p95", "p99", "p100", "32KB"].flatMap((sample) =>
      ["joint/fusion/0", "joint/fusion/1", "joint/fusion/2", "small/photon/2", "small/photon/99"].map(
        (profile) => sample + "/" + profile,
      ),
    ),
  )
  for (const r of report.results) {
    assert(remaining.delete(r.sample + "/" + r.variant + "/" + r.radius))
    if (r.sample === "32KB" && r.variant === "small/photon" && r.radius === 2) assert(r.bytes <= 32_000)
    const path = join(root, "runs", r.variant, String(r.radius), r.id + ".gca")
    assert.equal(statSync(path).size, r.bytes)
    assert.equal(fileHash(path), r.sha256)
    assert(r.openMS > 0 && r.firstForwardMS > 0 && r.firstReverseMS > 0)
    for (const t of [r.forward, r.reverse]) assert(t.n >= 300 && t.p50 > 0 && t.p95 >= t.p50 && t.p99 >= t.p95)
  }
  assert.equal(remaining.size, 0)
  return report
}

function validateProtocol() {
  const { design, scorer } = json(new URL("./protocol.json", import.meta.url))
  assert.equal(hash(JSON.stringify(design, null, 2)), scorer.designSHA256)
  const { snapshot } = design
  assert(snapshot.utc < design.utc && design.utc < scorer.utc && scorer.utc < snapshot.start)
  for (const [file, digest] of Object.entries({
    ...design.files,
    ...scorer.scoring,
    "prospective.py": snapshot["prospective.py"],
    "GOAL.md": snapshot["GOAL.md"],
  }))
    assert.equal(fileHash(new URL(file, import.meta.url)), digest, file)
  for (const key of ["osm", "augmented"]) {
    const timing = read("fresh/" + key + "/timing.json")
    for (const [field, value] of Object.entries(snapshot[key])) assert.equal(timing[field], value)
  }
  return snapshot
}

function prospective() {
  execFileSync("datasets/streets/.venv/bin/python", ["-B", "evals/streets/prospective.py", "score"])
  const trials = {}
  for (const key of ["osm", "augmented"]) {
    const dir = "prospective/" + key
    const report = read(dir + "/scores.json")
    const { usable, files, hours } = report.source
    assert.equal(Object.keys(files).length, 4)
    assert.equal(
      Object.values(hours).reduce((s, n) => s + n, 0),
      usable,
    )
    const timing = submission(
      dir,
      "prospective",
      report,
      { forward: usable, reverse: usable },
      key === "augmented",
    )
    const frozen = read("fresh/" + key + "/timing.json")
    for (const k of ["dataSHA256", "modelSHA256", "dataBytes"]) assert.equal(timing[k], frozen[k])
    for (const [direction, r] of Object.entries(report.scores)) {
      assert.equal(r.n, usable)
      verdict(key + " prospective " + direction + " normalized house >=95%", r.house1_norm >= 0.95 * usable, [
        r.house1_norm,
        usable,
      ])
    }
    trials[key] = report
  }
  return trials
}

function routing() {
  const output = execFileSync("datasets/streets/.venv/bin/python", ["-B", "evals/streets/nearby.py", "check"])
  const result = JSON.parse(output)
  const reference = read("fresh/augmented/scores.json")
  for (const key of ["forward", "reverse"]) {
    const { all, routed, comparisonSHA256 } = result[key]
    assert.equal(comparisonSHA256, reference.model_sha256[key])
    assert.equal(all.n, 165821)
    assert(routed.n > 0 && routed.n <= all.n)
    assert.equal(all.with_result, routed.with_result)
    console.log(key, "single-file routes and hits", routed.n, routed.house1_norm, "of", all.n)
  }
  return result
}

run("protocol", validateProtocol)
run("panels", panels)
run("sources", () => ({ primary: verifySources("pilot"), extension: verifySources("additional") }))
for (const part of ["pilot", "full", "additional", "sparse"]) run(part, () => checkCities(part))
if (results.pilot?.results && results.full?.results)
  results.selection = recommendations(results.pilot, results.full)
run("world", checkWorld)
run("rivals", competition)
run("http", () => {
  const report = checkHTTP()
  for (const [phase, r] of Object.entries(report))
    verdict("HTTP " + phase, r.clientPass && !r.errors && !r.warmupErrors, [r.requests, r.errors, r.p99MS])
  return report
})
run("earlier", earlier)
for (const release of ["261206", "261220"]) run("photon-" + release, () => photon(release))
run("photon-261220-e7", () => photon("261220", true))
run("number-lists", numberLists)
run("future", future)
run("prospective", prospective)
run("availability", availability)
run("cityless", () => {
  execFileSync("datasets/streets/.venv/bin/python", ["-B", "evals/streets/cityless.py", "verify"])
  const trial = read("selection/report.json")
  const { combined, original, cityless } = trial.scores
  const a = combined.augmented
  assert.equal(a.n, original.augmented.n + cityless.augmented.n)
  assert.equal(a.n, 205784)
  assert.equal(a.fail, 0)
  verdict("Reverse without requiring a city tag >=95%", a.house1_norm >= 0.95 * a.n, [a.house1_norm, a.n])
  return trial
})
run("limits", limits)
run("downloads", checkDownloads)
run("routing", routing)
run("blocks", () => {
  const report = checkBlocks()
  const routes = read("blocks/routes.json")
  assert.equal(routes.source, fileHash(join(root, "blocks/names.json")))
  assert.equal(routes.keys, report.directory.keys)
  assert.equal(routes.streets, report.directory.streets)
  assert.equal(routes.rows, report.directory.counts.osm + report.directory.counts.register)
  assert.equal(routes.maxBucket, report.directory.maxBucket)
  verdict("One exact address key fits in 32 KB", routes.oneKeyByteBound <= 32000, [
    routes.keys,
    routes.oneKeyByteBound,
  ])
  const output = execFileSync("datasets/streets/.venv/bin/python", ["-B", "evals/streets/score_blocks.py"])
  const scores = JSON.parse(output)
  for (const name of ["public", "future", "prospective"]) {
    const trial = scores[name]
    const forward = report[name].forward
    assert.equal(trial.outputSHA256, forward.outputSHA256)
    assert.equal(trial.inputSHA256, forward.inputSHA256)
    assert.equal(trial.transfers.n, forward.n)
    assert.equal(trial.scores.fail, 0)
    verdict(
      "32 KB " + name + " forward normalized house >=95%",
      trial.scores.house1_norm >= 0.95 * trial.scores.n,
      [trial.scores.house1_norm, trial.scores.n, trial.transfers.bytes.max],
    )
  }
  const { maxCold, owned } = report.inventory
  verdict("Coordinate blocks preserve the ordered results within 32 KB", maxCold <= 32000, [
    owned,
    maxCold,
    report.public.comparisons + report.future.comparisons + report.prospective.comparisons,
  ])
  return { ...report, routes, scores }
})
run("timing", timings)
for (const part of parts) assert(Object.hasOwn(results, part), "Unknown check: " + part)
if (!parts.length && !process.exitCode) save(join(output, "summary.json"), { results, verdicts })
