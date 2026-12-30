// node models/landmarks/build/unknown.ts [least=1500]   Asks the geocoder, without sights, for every town and area of Wikidata by all its names.
//
// datasets/sights/unknown.tsv: item, name, for each name that didn't give the right place. build.ts stores those: "Бостон", "戛纳".
// least: page views by the people who would type a name, below which it isn't asked.
import { spawn } from "node:child_process"
import { createReadStream, createWriteStream, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { createInterface } from "node:readline"
import { distanceKm } from "../../../evals/places.ts"
import { SHARE, OTHER, ALIAS, spoken } from "./share.ts"

const LEAST = +(process.argv.find((a) => a.startsWith("least="))?.slice(6) ?? "1500"), D = "datasets/sights/unknown"
const [part, parts] = [process.env.PART, availableParallelism()]
if (part === undefined) {
  const towns = new Map<string, string[]>()
  for (const l of readFileSync("datasets/sights/placed.tsv", "utf8").trimEnd().split("\n")) { const f = l.split("\t"); if (f[4] === "town" || f[4].startsWith("area ")) towns.set(f[0], f) }
  const rows: string[][] = []
  const known = new Set<string>()
  for await (const l of createInterface({ input: createReadStream("datasets/sights/names.tsv") })) {
    const [id, lang, alias, ...rest] = l.split("\t"), t = towns.get(id), name = rest.join(" ").replace(/ \([^)]*\)$/, "")
    if (!t || !name || name.length > 90) continue
    const base = lang.split("-")[0], share = (spoken.get(t[5])?.has(base) ? 1 : (SHARE[base] ?? OTHER)) * (alias === "1" ? ALIAS : 1)
    if (+t[3] * share < LEAST || known.has(`${id}|${name}`)) continue
    known.add(`${id}|${name}`)
    rows.push([t[5], id, t[1], t[2], t[4] === "town" ? "25" : t[4] === "area 2" ? "50" : "150", name])
  }
  // One country after another, so that few packs are opened twice.
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  for (let i = 0; i < parts; i++) writeFileSync(`${D}-${i}.in`, rows.slice(Math.floor((rows.length * i) / parts), Math.floor((rows.length * (i + 1)) / parts)).map((r) => r.join("\t")).join("\n"))
  const codes = await Promise.all(Array.from({ length: parts }, (_, i) => new Promise((done) => spawn(process.execPath, ["--max-old-space-size=4000", import.meta.filename], { env: { ...process.env, PART: `${i}`, SIGHTS: "none" }, stdio: "inherit" }).on("close", done))))
  if (codes.some(Boolean)) throw Error("a process failed")
  const out = Array.from({ length: parts }, (_, i) => readFileSync(`${D}-${i}.out`, "utf8")).join("")
  writeFileSync("datasets/sights/unknown.tsv", out)
  console.log(`${rows.length} names of ${towns.size} towns and areas asked, ${out.split("\n").length - 1} not known`)
} else {
  const { geocode } = await import("../../../packages/forward/src/local.ts")
  const out = createWriteStream(`${D}-${part}.out`)
  for (const l of readFileSync(`${D}-${part}.in`, "utf8").split("\n")) {
    const [, id, lat, lng, km, name] = l.split("\t")
    if (!name) continue
    const hit = await geocode(name).catch(() => null)
    if (!hit || distanceKm(hit.lat, hit.lng, +lat, +lng) > +km) out.write(`${id}\t${name}\n`)
  }
  await new Promise((done) => out.end(done))
}
