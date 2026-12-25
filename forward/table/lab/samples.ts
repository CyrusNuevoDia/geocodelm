// node lab/samples.ts   ->   lab/samples.jsonl : tuning rows made from data/train alone, shaped like the benchmark.
// "new" aliases are ones that `build.ts hold` leaves out of its table.
import { readFileSync, writeFileSync } from "node:fs"
import { fold, random, typo } from "../../../bench/noise.ts"
import { isHeldOut } from "./holdout.ts"
const read = (f: string) => readFileSync(new URL(`../../../data/train/${f}`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const places = read("places.jsonl").sort((a, b) => b.population - a.population || a.id - b.id)
const rank = new Map(places.map((p, i) => [p.id, i]))
const claimant = new Map<string, number>()
const claim = (text: string, i: number) => { const key = fold(text); if (key && (claimant.get(key) ?? Infinity) > i) claimant.set(key, i) }
places.forEach((p, i) => { claim(p.name, i); claim(p.ascii, i) })
const aliases = read("aliases.jsonl").map((a) => ({ ...a, i: rank.get(a.id)! }))
for (const a of aliases) claim(a.text, a.i)
const next = random("table:tuning")
const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const rows: object[] = []
const add = (kind: string, sample: string, query: string, i: number) => rows.push({ kind, sample, query, lat: places[i].lat, lng: places[i].lng })
function sample<T>(items: T[], population: (t: T) => number, n: number) {
  const by = (key: (t: T) => number) => items.map((t) => [key(t), t] as const).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, t]) => t)
  return [...by(() => next()).map((item) => ({ item, s: "uniform" })), ...by((t) => Math.log(next()) / (population(t) + 1)).map((item) => ({ item, s: "weighted" }))]
}
for (const latin of [true, false]) {
  const pool = aliases.filter((a) => isHeldOut(a.text) && isLatin(a.text) === latin && fold(a.text).length >= 3 && claimant.get(fold(a.text)) === a.i && !/^[A-Z]{2,4}$/.test(a.text))
  for (const { item, s } of sample(pool, (a) => places[a.i].population, 400)) add(latin ? "new-latin" : "new-other", s, item.text, item.i)
}
const long = places.map((p, i) => ({ i, f: fold(p.ascii), pop: p.population })).filter((p) => p.f.length >= 5 && claimant.get(p.f) === p.i)
for (const { item, s } of sample(long, (p) => p.pop, 400)) {
  let query = typo(item.f, next)
  for (let tries = 0; claimant.has(fold(query)) && tries < 20; tries++) query = typo(item.f, next)
  if (!claimant.has(fold(query))) add("typo", s, query, item.i)
}
const follow = new Map<string, string[]>()
for (const p of places) { const s = `^^^${fold(p.ascii)}$`; for (let i = 3; i < s.length; i++) { const c = s.slice(i - 3, i); follow.get(c)?.push(s[i]) ?? follow.set(c, [s[i]]) } }
const fakes = new Set<string>()
while (fakes.size < 2000) {
  let s = "^^^"
  while (!s.endsWith("$") && s.length < 30) { const options = follow.get(s.slice(-3))!; s += options[Math.floor(next() * options.length)] }
  const name = s.slice(3).replace("$", "")
  if (name.length >= 6 && !claimant.has(name)) fakes.add(name)
}
for (const query of fakes) rows.push({ kind: "fake", sample: "", query })
for (const line of readFileSync(new URL("../../../data/train/messy.jsonl", import.meta.url), "utf8").split("\n").slice(0, 1200)) { const r = JSON.parse(line); rows.push({ kind: "messy", sample: "", query: r.query, lat: r.lat, lng: r.lng }) }
writeFileSync(new URL("samples.jsonl", import.meta.url), rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
console.log(rows.length)
