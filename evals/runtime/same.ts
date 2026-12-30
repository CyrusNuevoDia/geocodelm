// node evals/runtime/same.ts <package folder> <older dist folder> [points=300000]
//
// Whether two builds of a package give the same answers. Reverse: label() on the dev points and on random ones, half of them
// anywhere and half close to a dev point, and everything reverse() returns on some of them. Forward: everything forward() returns
// on the dev queries, the made-up messy ones and the tuning half of the real ones.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cases, isHeld } from "../cases.ts"

const [now, before, option = "points=300000"] = process.argv.slice(2)
const [a, b] = await Promise.all([resolve(now, "dist"), resolve(before)].map(async (dist) => (await import(`${dist}/index.js`)).open()))
const rows = (file: string) => readFileSync(new URL(`../../datasets/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

let apart = 0
const compare = (what: unknown, one: unknown, two: unknown) => {
  if (JSON.stringify(one) === JSON.stringify(two)) return
  if (apart++ < 5) console.log("DIFFERENT", what, one, two)
}
if (now.includes("reverse")) {
  let seed = 1
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
  const dev: [number, number][] = rows("reverse/dev.jsonl").map((r) => [r.lat, r.lng])
  const points = [...dev]
  for (let i = 0; i < +option.split("=")[1]; i++) {
    const [lat, lng] = dev[Math.floor(random() * dev.length)]
    points.push(i % 2 ? [random() * 180 - 90, random() * 360 - 180] : [lat + random() - 0.5, lng + random() - 0.5])
  }
  const [lats, lngs] = [0, 1].map((k) => Float64Array.from(points, (p) => p[k]))
  const [one, two] = [a.label(lats, lngs), b.label(lats, lngs)]
  for (const kind of ["town", "region", "country"]) for (let i = 0; i < points.length; i++) if (one[kind][i] !== two[kind][i]) compare([kind, points[i]], one[kind][i], two[kind][i])
  for (let id = 0; id < Math.max(a.towns, b.towns); id += 7) compare(id, a.town(id), b.town(id))
  for (let i = 0; i < points.length; i += i < dev.length ? 1 : 29) compare(points[i], a.reverse(...points[i]), b.reverse(...points[i]))
  console.log(`${now}: ${points.length} points labelled, ${apart} differences`)
} else {
  const queries = [...rows("bench/dev.jsonl").filter((r) => r.kind !== "reverse").map((r) => r.query), ...rows("bench/messy.jsonl").map((r) => r.query), ...cases.filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => c.query)]
  for (const query of queries) compare(query, a.forward(query), b.forward(query))
  console.log(`${now}: ${queries.length} queries, ${apart} differences`)
}
process.exit(apart ? 1 : 0)
