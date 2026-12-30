// node models/router/build/fit.ts <router.bin> [--check] [--kinds] [--bar=0.5] : sets the weights in the file on half of the tuning places and
// reports both halves. With --check nothing is changed. Every kind of search counts the same inside its group, however many rows it has.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { random } from "../../../evals/noise.ts"
import { openRouter } from "../src/index.ts"

type Row = { set: string; group: string; kind: string; query: string; country: string; lat?: number; lng?: number }
const [path, ...flags] = process.argv.slice(2)
const file = readFileSync(path)
const bytes = new Uint8Array(file).buffer
const weights = new Float32Array(bytes, 32, 8) // temperature, name is the whole search, at its end, elsewhere, bar, bar with the country given, nearKm, nearWeight
const { read, raises } = openRouter(bytes)
const countries = new Uint32Array(bytes, 0, 8)[5]
const codes = Array.from({ length: countries }, (_, i) => file.toString("latin1", 64 + i * 2, 66 + i * 2))
const rows: Row[] = readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r: Row) => r.kind !== "fake" && r.query.trim())
const all = [...rows.keys()]
// By place, so that one place's spellings stay together.
const first = rows.map((r) => createHash("sha256").update(`router ${r.lat === undefined ? r.query : `${r.lat.toFixed(2)},${r.lng!.toFixed(2)}`}`).digest()[0] % 2 === 0)

// A group's share of the whole, 1 unless named here. Nobody knows the real mix. This one leans on the regional searches, which the packs are judged on.
const SHARE: Record<string, number> = { "outside first": 1.5, "outside more": 1.5, "blanks real": 0.5 }
const groupOf = (r: Row) => (r.set === "blanks" ? `blanks ${r.country ? "real" : "nothing"}` : `${r.set} ${r.group}`)
const halves = [true, false].map((half) => {
  const w = new Float64Array(rows.length)
  for (const [group, these] of Map.groupBy(all.filter((i) => first[i] === half), (i) => groupOf(rows[i]))) {
    const kinds = Map.groupBy(these, (i) => rows[i].kind)
    for (const members of kinds.values()) for (const i of members) w[i] = (SHARE[group] ?? 1) / kinds.size / members.length
  }
  return w
})
/** The weighted mean of `value` in percent, over the rows of `of` that `only` lets through. */
function mean(of: Float64Array, value: (i: number) => number, only: (i: number) => boolean = () => true) {
  let sum = 0, total = 0
  for (const i of all) if (of[i] && only(i)) { sum += of[i] * value(i); total += of[i] }
  return (100 * sum) / total
}
const alone = rows.map((r) => read(r.query)), raised = rows.map((r) => raises(r.query))
const right = rows.map((r) => (r.country ? codes.indexOf(r.country) + 1 : 0))
function chances(i: number, w: ArrayLike<number>) {
  const scores = alone[i].slice()
  for (const { country, boost, where } of raised[i]) scores[country + 1] += boost * w[1 + where]
  let top = -Infinity
  for (const s of scores) if (s > top) top = s
  const e = scores.map((s) => Math.exp((s - top) * w[0]))
  const total = e.reduce((a, b) => a + b, 0)
  return e.map((x) => x / total)
}
const loss = (w: ArrayLike<number>, of: Float64Array) => mean(of, (i) => -Math.log(Math.max(1e-7, chances(i, w)[right[i]]))) / 100

if (!flags.includes("--check")) {
  let best = [0.9, 0.9, 0.6, 0.4], low = loss(best, halves[0])
  for (const step of [0.3, 0.12, 0.05]) for (let moved = true; moved; ) {
    moved = false
    for (let k = 0; k < best.length; k++) for (const sign of [-1, 1]) {
      const next = best.with(k, best[k] * (1 + sign * step)), l = loss(next, halves[0])
      if (l < low - 1e-5) { best = next; low = l; moved = true }
    }
  }
  weights.set(best)
  console.log(`temperature, whole, end, elsewhere ${best.map((x) => x.toFixed(2)).join(" ")}, loss ${low.toFixed(4)}, on the other half ${loss(best, halves[1]).toFixed(4)}`)
  weights[4] = +(flags.find((f) => f.startsWith("--bar="))?.slice(6) ?? 0.5)
}
const p = all.map((i) => chances(i, weights))

// A point near the place: how much it should count, if one caller in five is somewhere else entirely.
const next = random("near")
const some = all.filter((i) => rows[i].country && rows[i].lat !== undefined && i % 7 === 0)
const points = some.map((i) => {
  const other = rows[some[Math.floor(next() * some.length)]], km = next() < 0.5 ? 20 : 150, angle = next() * 2 * Math.PI
  const { lat, lng } = rows[i] as { lat: number; lng: number }
  const near = { lat: Math.max(-89, Math.min(89, lat + (km / 111) * Math.sin(angle))), lng: lng + ((km / 111) * Math.cos(angle)) / Math.max(0.2, Math.cos((lat * Math.PI) / 180)) }
  return { near, far: { lat: other.lat!, lng: other.lng! } }
})
function withPoint(which: "near" | "far", half: boolean, count: (chance: number, rank: number) => number) {
  const { route } = openRouter(bytes)
  let sum = 0, n = 0
  for (const [k, i] of some.entries()) {
    if (first[i] !== half) continue
    const found = route(rows[i].query, countries, { near: points[k][which] })
    const rank = found.findIndex((r) => r.country === rows[i].country)
    sum += count(rank < 0 ? 1e-7 : found[rank].probability, rank)
    n++
  }
  return sum / n
}
if (!flags.includes("--check")) {
  const bar = weights[4]
  weights[4] = 1 // nothing is refused here
  let best = [Infinity, 0, 0]
  for (const km of [50, 100, 200, 400]) for (const weight of [2, 4, 5, 6, 8]) {
    weights[6] = km; weights[7] = weight
    const l = 0.8 * withPoint("near", true, (c) => -Math.log(Math.max(1e-7, c))) + 0.2 * withPoint("far", true, (c) => -Math.log(Math.max(1e-7, c)))
    if (l < best[0]) best = [l, km, weight]
  }
  weights[6] = best[1]; weights[7] = best[2]; weights[4] = bar
  writeFileSync(path, new Uint8Array(bytes))
}
{
  const [bar, weight] = [weights[4], weights[7]]
  weights[4] = 1
  const is = (_: number, rank: number) => +(rank === 0)
  const [near, far] = [100 * withPoint("near", false, is), 100 * withPoint("far", false, is)]
  weights[7] = 0
  console.log(`a point: ${weights[6]} km, weight ${weight}. On the other half, right country first: ${(100 * withPoint("near", false, is)).toFixed(1)} without, ${near.toFixed(1)} with a point 20 or 150 km from the place, ${far.toFixed(1)} with one at another search's place`)
  weights[7] = weight; weights[4] = bar
}

console.log("\nbar for no place: non-places answered, real places refused, on the half fitted on and the other")
for (const bar of [0.98, 0.9, 0.7, 0.5, 0.3, 0.2, 0.1, 0.05, 0.02, 0.01]) console.log(String(bar).padEnd(8), ...halves.flatMap((of) => [mean(of, (i) => +(p[i][0] <= bar), (i) => !rows[i].country), mean(of, (i) => +(p[i][0] > bar), (i) => !!rows[i].country)]).map((x) => x.toFixed(1).padStart(8)))

const pad = (x: number) => x.toFixed(1).padStart(8)
const bar = weights[4]
const lists = p.map((p, i) => {
  const order = Array.from({ length: countries }, (_, c) => c).sort((a, b) => p[b + 1] - p[a + 1]).slice(0, 3)
  const rank = order.indexOf(right[i] - 1)
  return { nothing: p[0] > bar, rank: rank < 0 || p[0] > bar ? 99 : rank, top: order.map((c) => p[c + 1] / (1 - p[0])) }
})
for (const [name, of] of [["fitted on", halves[0]], ["the other half", halves[1]]] as const) {
  console.log(`\n${`${name}, bar ${bar.toFixed(2)}`.padEnd(46)}rows   first  in two  in 3  nothing   sure of`)
  const line = (label: string, only: (i: number) => boolean) => {
    const n = all.filter((i) => of[i] && only(i)).length
    if (n) console.log(`${label.slice(0, 44).padEnd(45)}${String(n).padStart(5)}${[1, 2, 3].map((k) => pad(mean(of, (i) => +(lists[i].rank < k), only))).join("")}${pad(mean(of, (i) => +lists[i].nothing, only))}${pad(mean(of, (i) => lists[i].top[0], only))}`)
  }
  for (const group of new Set(rows.map(groupOf))) {
    const only = (i: number) => groupOf(rows[i]) === group
    line(group, only)
    if (flags.includes("--kinds") && group !== "blanks nothing") for (const kind of new Set(rows.filter((_, i) => only(i)).map((r) => r.kind))) line(`  ${kind}`, (i) => only(i) && rows[i].kind === kind)
  }
  console.log("packs opened, on average, against how often the right one is among them (opened in order until their chances reach a bar, at most 3)")
  for (const [label, only] of [["regional", (i: number) => rows[i].set === "regions"], ["outside", (i: number) => rows[i].set === "outside"], ["all real", (i: number) => !!rows[i].country]] as const)
    console.log(`  ${label.padEnd(10)}${[0, 0.5, 0.7, 0.8, 0.9, 0.95, 0.97, 0.98, 0.99].map((bar) => {
      const opened = (i: number) => { let n = 0, sum = 0; while (n < 3 && (n === 0 || sum < bar)) sum += lists[i].top[n++]; return n }
      return `${bar}: ${(mean(of, opened, only) / 100).toFixed(2)} ${mean(of, (i) => +(lists[i].rank < opened(i)), only).toFixed(1)}`
    }).join(" | ")}`)
}
