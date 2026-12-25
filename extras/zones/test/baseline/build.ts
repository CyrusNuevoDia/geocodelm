// node extras/zones/test/baseline/build.ts
//
// Three packages to beat, made from the cities500 time zone column and finished packages:
//   country: the zone most people in the country live in, the country found by reverse/table/10mb
//   nearest: the zone of the nearest cities500 town
//   both: the zone of the nearest town in the same country. forward() finds the place with forward/both/10mb
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const here = import.meta.dirname, root = resolve(here, "../../../..")
const towns = readFileSync(`${root}/data/geonames/cities500.txt`, "utf8").trimEnd().split("\n").map((l) => l.split("\t")).filter((c) => c[17])
const zones = [...new Set(towns.map((c) => c[17]))], countries = [...new Set(towns.map((c) => c[8]))]
const bytes = Buffer.concat([
  new Uint8Array(new Float32Array(towns.flatMap((c) => [+c[4], +c[5]])).buffer),
  new Uint8Array(new Uint16Array(towns.flatMap((c) => [zones.indexOf(c[17]), countries.indexOf(c[8])])).buffer),
])
const people = new Map<string, Map<string, number>>()
for (const c of towns) {
  const of = people.get(c[8]) ?? people.set(c[8], new Map()).get(c[8])!
  of.set(c[17], (of.get(c[17]) ?? 0) + +c[14] + 1)
}
const main = Object.fromEntries([...people].map(([country, of]) => [country, [...of].sort((a, b) => b[1] - a[1])[0][0]]))

const reader = `
const { readFileSync } = await import("node:fs")
const bytes = readFileSync(new URL("towns.bin", import.meta.url)), n = ${towns.length}
const at = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + n * 8)), of = new Uint16Array(bytes.buffer.slice(bytes.byteOffset + n * 8, bytes.byteOffset + n * 12))
const zones = ${JSON.stringify(zones)}, countries = ${JSON.stringify(countries)}
function nearest(lat, lng, country) {
  const wanted = countries.indexOf(country), squash = Math.cos((lat * Math.PI) / 180) ** 2
  let best = -1, least = Infinity
  for (let i = 0; i < n; i++) {
    if (wanted >= 0 && of[i * 2 + 1] !== wanted) continue
    const y = at[i * 2] - lat, x = Math.abs(at[i * 2 + 1] - lng), d = y * y + Math.min(x, 360 - x) ** 2 * squash
    if (d < least) [best, least] = [i, d]
  }
  return best < 0 ? null : zones[of[best * 2]]
}
`
const wrap = `const add = (hit, zone) => hit && { ...hit, timezone: zone(hit) }\n`
const packages = {
  nearest: `${reader}export const open = async () => ({ reverse: (lat, lng) => ({ kind: "point", lat, lng, timezone: nearest(lat, lng) }) })\n`,
  country: `import * as places from "./reverse/index.js"\n${wrap}const main = ${JSON.stringify(main)}\nexport async function open() {\n  const inner = await places.open()\n  return { reverse: (lat, lng) => add(inner.reverse(lat, lng), (hit) => main[hit.country] ?? null) }\n}\n`,
  both: `import * as places from "./reverse/index.js"\nimport * as names from "./forward/index.js"\n${reader}${wrap}export async function open() {\n  const [inner, finder] = await Promise.all([places.open(), names.open()])\n  return {\n    reverse: (lat, lng) => add(inner.reverse(lat, lng), (hit) => nearest(lat, lng, hit.country)),\n    forward: (text, options) => add(finder.forward(text, options), (hit) => nearest(hit.lat, hit.lng, hit.country)),\n  }\n}\n`,
}
const copy = (from: string, to: string) => cpSync(realpathSync(`${root}/${from}/dist`), to, { recursive: true })
for (const [name, code] of Object.entries(packages)) {
  const dist = `${here}/${name}/dist`
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(dist, { recursive: true })
  writeFileSync(`${dist}/index.js`, code)
  if (name !== "country") writeFileSync(`${dist}/towns.bin`, bytes)
  if (name !== "nearest") copy("reverse/table/10mb", `${dist}/reverse`)
  if (name === "both") copy("forward/both/10mb", `${dist}/forward`)
}
console.log(`${towns.length} towns, ${zones.length} zones`)
