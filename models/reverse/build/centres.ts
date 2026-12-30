// node models/reverse/build/centres.ts <package folder> [<package folder to compare with>]
//
// What a package calls the centre of each city in cities500, by country, and points 1 km around the centres of the larger ones.
// "Own name" is GeoNames' main name, with or without accents. "Any name" also takes its list of other names, which for a
// district can hold its city's and the reverse.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

type City = { name: string; ascii: string; other: string[]; lat: number; lng: number; country: string; people: number }
type Answer = { name: string; city: string | null; region: string; country: string; match: string } | null
const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const cities: City[] = readFileSync(resolve(import.meta.dirname, "../../../datasets/geonames/cities500.txt"), "utf8").trimEnd().split("\n")
  .map((line) => line.split("\t"))
  .filter((c) => c[7] !== "PPLX" && +c[14] >= 15000) // PPLX is part of a city, and often carries the population of the whole
  .map((c) => ({ name: c[1], ascii: c[2], other: c[3].split(","), lat: +c[4], lng: +c[5], country: c[8], people: +c[14] }))
  .sort((a, b) => b.people - a.people)
const own = (c: City, hit: Answer) => !!hit && [c.name, c.ascii].some((n) => fold(n) === fold(hit.name))
const any = (c: City, hit: Answer) => own(c, hit) || (!!hit && c.other.some((n) => fold(n) === fold(hit.name)))
const around = (c: City) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([n, e]) => [c.lat + n / 111.2, c.lng + e / 111.2 / Math.cos((c.lat * Math.PI) / 180)] as const)

const dirs = process.argv.slice(2)
const answers = await Promise.all(dirs.map(async (dir) => {
  const { reverse } = await (await import(resolve(dir, "dist/index.js"))).open()
  return { centre: cities.map((c) => reverse(c.lat, c.lng) as Answer), ring: cities.map((c) => (c.people < 100000 ? [] : around(c).map(([lat, lng]) => reverse(lat, lng) as Answer))) }
}))
const show = (of: number[], right: (d: number, i: number) => number) => dirs.map((_, d) => `${((100 * of.reduce((s, i) => s + right(d, i), 0)) / of.length).toFixed(1)}`).join(" was ")
const at = cities.map((_, i) => i)
for (const least of [1e6, 1e5, 15000]) {
  const of = at.filter((i) => cities[i].people >= least)
  const pairs = dirs.length > 1 ? [0, 1].map((d) => of.filter((i) => own(cities[i], answers[d].centre[i]) && !own(cities[i], answers[1 - d].centre[i])).length) : []
  console.log(`${dirs[0]}, ${of.length} cities of ${least}: own name ${show(of, (d, i) => +own(cities[i], answers[d].centre[i]))}, any name ${show(of, (d, i) => +any(cities[i], answers[d].centre[i]))}${pairs.length ? `, only first right ${pairs[0]}, only second ${pairs[1]}` : ""}`)
  if (least <= 1e5) {
    const by = [...Map.groupBy(of, (i) => cities[i].country)].filter(([, is]) => is.length >= (least === 1e5 ? 10 : 60)).sort((a, b) => b[1].length - a[1].length)
    console.log("  " + by.map(([c, is]) => `${c} ${is.length}: ${show(is, (d, i) => +own(cities[i], answers[d].centre[i]))}`).join("; "))
  }
}
const ringed = at.filter((i) => cities[i].people >= 1e5)
console.log(`  1 km around those of 100,000: own name ${show(ringed, (d, i) => answers[d].ring[i].filter((h) => own(cities[i], h)).length / 4)}`)
if (dirs.length > 1) {
  const moved = at.filter((i) => ["region", "country"].some((k) => (answers[0].centre[i] as any)?.[k] !== (answers[1].centre[i] as any)?.[k]))
  console.log("  lost: " + at.filter((i) => own(cities[i], answers[1].centre[i]) && !own(cities[i], answers[0].centre[i])).slice(0, 12).map((i) => `${cities[i].name} ${cities[i].country} -> ${answers[0].centre[i]?.name}`).join("; "))
  console.log(`  region or country differs at ${moved.length} centres: ${moved.slice(0, 8).map((i) => `${cities[i].name} ${answers[1].centre[i]?.region} -> ${answers[0].centre[i]?.region}`).join("; ")}`)
}
console.log("  still another name, largest first: " + at.filter((i) => !any(cities[i], answers[0].centre[i])).slice(0, 25).map((i) => `${cities[i].name} ${cities[i].country} -> ${answers[0].centre[i]?.name}`).join("; "))
