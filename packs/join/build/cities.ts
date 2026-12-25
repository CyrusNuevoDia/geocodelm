// node packs/join/build/cities.ts [out=packs/join/dist/cities.bin] : the countries of the world's large cities by name, for marks.ts.
//
// Every city of 100,000 people or more in cities500, by its main name only. The largest one with a name has it, and one in another country shares it
// if it has at least a third as many people.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { plain } from "../marks.ts"

const out = process.argv.find((a) => a.startsWith("out="))?.slice(4) ?? "packs/join/dist/cities.bin"
const by = new Map<string, { country: string; people: number }[]>()
for (const line of readFileSync("data/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
  const c = line.split("\t")
  // PPLX is part of a city, and often carries the population of the whole.
  if (c[7] === "PPLX" || !(+c[14] >= 30000)) continue
  for (const name of new Set([plain(c[1]), plain(c[2])])) if (name && !name.includes(",")) by.set(name, [...(by.get(name) ?? []), { country: c[8], people: +c[14] }])
}
const lists = new Map<string, string[]>()
for (const [name, homes] of by) {
  homes.sort((a, b) => b.people - a.people)
  if (homes[0].people < 100000) continue
  for (const country of new Set(homes.filter((h) => h.people * 3 >= homes[0].people).map((h) => h.country))) lists.set(country, [...(lists.get(country) ?? []), name])
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, [...lists].map(([country, names]) => `${country} ${names.sort().join(",")}`).join("\n"))
console.log(`${by.size} names, ${[...lists.values()].reduce((s, l) => s + l.length, 0)} kept`)
