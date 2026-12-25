// node train/collect.ts <folder> [scale]   ->   work/judge.*.bin   (three processes, a few minutes)
//
// Runs a package over searches it hasn't trained on (and a share of aliases it has), and records what it knows about every
// candidate, so train/judge.py can learn to weigh it.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { execFileSync, spawn } from "node:child_process"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"
import { loadTrain, random } from "../places.ts"
import { JUDGED } from "../src/judge.ts"

const SHARDS = 3
const [folder, scale = "1", shard] = process.argv.slice(2)
if (shard === undefined) {
  const runs = Array.from({ length: SHARDS }, (_, i) => new Promise<number | null>((done) => spawn(process.execPath, [import.meta.filename, folder, scale, String(i)], { stdio: "inherit" }).on("exit", done)))
  if ((await Promise.all(runs)).some((code) => code !== 0)) process.exit(1)
  process.exit(0)
}
const { open } = await import(resolve(folder, "dist/index.js"))
const geocoder = await open()
const { places } = loadTrain()
const work = (name: string) => new URL(`../work/${name}`, import.meta.url)
const load = (split: string) => {
  const bin = (column: string) => { const b = readFileSync(work(`${split}.${column}.bin`)); return new Int32Array(b.buffer, b.byteOffset, b.length / 4) }
  return { texts: readFileSync(work(`${split}.txt`), "utf8").split("\n"), place: bin("place"), kind: bin("kind") }
}
const next = random("judge")
type Row = { text: string; place: number }
const pools = Object.fromEntries(["validation", "train"].map((split) => [split, load(split)]))
const pool = (split: string, kind: number) => {
  const { texts, place, kind: kinds } = pools[split]
  const rows: Row[] = []
  for (let i = 0; i < kinds.length; i++) if (kinds[i] === kind) rows.push({ text: texts[i], place: place[i] })
  return rows
}
const draw = (rows: Row[], count: number, weight: (r: Row) => number) =>
  rows.map((r) => [Math.log(next()) / weight(r), r] as const).sort((a, b) => b[0] - a[0]).slice(0, count * +scale).map(([, r]) => r)
const both = (name: string, rows: Row[], count = 1000): [string, Row[]][] => [
  [`${name} even`, draw(rows, count, () => 1)],
  [`${name} weighted`, draw(rows, count, (r) => places[r.place].population + 1)],
]
// Another seed than the training and reporting files use.
if (!existsSync(work("messy.jsonl"))) execFileSync("node", [resolve(import.meta.dirname, "../../../bench/messy.ts"), work("messy.jsonl").pathname, "6000", "judge"])
const byId = new Map(places.map((p, i) => [p.id, i]))
const messy = readFileSync(work("messy.jsonl"), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).map((m) => ({ text: m.query, place: byId.get(m.id)! }))

const groups = [
  ...both("name", pool("train", 0), 500), ...both("hinted", pool("validation", 7), 1000),
  ...both("known latin", pool("train", 1)), ...both("known other", pool("train", 2)),
  ...both("new latin", pool("validation", 1), 1500), ...both("new other", pool("validation", 2), 1500),
  ...both("typo", pool("validation", 3), 1500),
  ["messy", draw(messy, 2500, () => 1)] as const, ["long", draw(pool("validation", 9), 2500, () => 1)] as const, ["fake", draw(pool("validation", 4), 4000, () => 1)] as const,
]
const K = 64
const total = Math.floor((groups.reduce((sum, [, rows]) => sum + rows.length, 0) + SHARDS - 1 - +shard) / SHARDS)
const features = new Float32Array(total * K * JUDGED)
const near = new Uint8Array(total * K) // 1 for a candidate in the right place, 2 for one elsewhere, 0 for none
const group = new Uint8Array(total)
let q = 0
let turn = 0
groups.forEach(([, rows], g) => {
  for (const { text, place } of rows) {
    if (turn++ % SHARDS !== +shard) continue
    const seen = geocoder.consider(text)
    seen?.places.forEach((p: number, k: number) => {
      features.set(seen.rows[k], (q * K + k) * JUDGED)
      near[q * K + k] = place >= 0 && distanceKm(places[p].lat, places[p].lng, places[place].lat, places[place].lng) <= 25 ? 1 : 2
    })
    group[q++] = g
  }
})
writeFileSync(work(`judge.features.${shard}.bin`), features)
writeFileSync(work(`judge.near.${shard}.bin`), near)
writeFileSync(work(`judge.group.${shard}.bin`), group)
writeFileSync(work("judge.json"), JSON.stringify({ shards: SHARDS, candidates: K, features: JUDGED, groups: groups.map(([name]) => name) }))
console.log(total, "searches")
