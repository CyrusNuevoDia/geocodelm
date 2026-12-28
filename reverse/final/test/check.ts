// node reverse/final/test/check.ts [package folder to plant strips in, or reverse/final2/1mb]
//
// Tests the test: made-up packages have to score what they deserve, and planted strips have to be found.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { keys } from "./names.ts"

let failed = 0
const check = (what: string, right: boolean, saw: unknown = "") => {
  console.log(right ? "ok    " : "FAILED", what, saw)
  if (!right) failed++
}

const same = (a: string, b: string) => keys(a).some((k) => keys(b).includes(k))
for (const [a, b] of [["Shinjuku", "Shinjuku-ku"], ["Shinjuku Ku", "Shinjuku"], ["新宿区", "新宿"], ["Yatomi Shi", "Yatomi"], ["Hefei Shi", "Hefei"], ["Stockholms kommun", "Stockholm"], ["City of Sydney", "Sydney"], ["Berlin, Stadt", "Berlin"], ["Municipio de Flores", "Flores"], ["Donostia / San Sebastián", "San Sebastian"], ["Łódź", "Lodz"], ["서울시", "서울"], ["Rankoshimachi", "Rankoshi Chō"]])
  check(`${a} is ${b}`, same(a, b))
for (const [a, b] of [["Kita-ku", "Minato-ku"], ["Santa Ana", "Santa Rosa"], ["新宿区", "渋谷区"], ["San José de Ocoa", "San José"]]) check(`${a} isn't ${b}`, !same(a, b))

const root = resolve(import.meta.dirname, "../../..")
const temporary = mkdtempSync(resolve(realpathSync(tmpdir()), "regional-"))
const make = (name: string, code: string, files: Record<string, string> = {}) => {
  const dist = resolve(temporary, name, "dist")
  mkdirSync(dist, { recursive: true })
  for (const [file, text] of Object.entries({ "index.js": code, ...files })) writeFileSync(resolve(dist, file), text)
  return resolve(temporary, name)
}
const run = (script: string, ...args: string[]) => {
  const done = spawnSync(process.execPath, [resolve(import.meta.dirname, script), ...args], { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28 })
  if (done.status === null || done.stderr.includes("Error")) console.log(done.stderr)
  return { text: done.stdout, status: done.status }
}

const rows = readFileSync(resolve(root, "data/regions/test/tuning.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const answers = rows.map((r) => ({
  city: r.said ? (r.said.town ? (r.said.municipality ?? r.said.name) : null) : (r.town?.names[0] ?? null),
  region: r.said?.region?.[0] ?? r.region?.[0],
  country: r.country[0],
  lat: r.lat,
  lng: r.lng,
}))
const look = `import { readFileSync } from "node:fs"
export const open = async () => { const known = new Map(JSON.parse(readFileSync(new URL("answers.json", import.meta.url), "utf8"))); return { reverse: (lat, lng) => known.get(lat + "," + lng) ?? null } }`
const book = (shift: number) => ({ "answers.json": JSON.stringify(rows.map((r, i) => [`${r.lat},${r.lng}`, answers[(i + shift) % rows.length]])) })
const result = (dir: string) => {
  const { text } = run("score.ts", dir)
  const [, score, tiny] = /regional score .*?: ([\d.]+)\. Tiny areas, country right: ([\d.]+)/.exec(text) ?? []
  return { score: +score, tiny: +tiny, text }
}
const perfect = result(make("perfect", look, book(0)))
check("a perfect answerer scores 100", perfect.score === 100 && perfect.tiny === 100, `${perfect.score}, tiny ${perfect.tiny}`)
if (perfect.score !== 100) console.log(run("score.ts", resolve(temporary, "perfect"), "--misses").text.split("\n").filter((l) => l.includes(" wrong ")).slice(0, 12).join("\n"))
const empty = result(make("empty", "export const open = async () => ({ reverse: () => null })"))
check("an empty one scores 0", empty.score === 0 && empty.tiny === 0, `${empty.score}, tiny ${empty.tiny}`)
const shuffled = result(make("shuffled", look, book(Math.floor(rows.length / 2) + 1)))
check("one that gives another point's answer scores under 5", shuffled.score < 5, `${shuffled.score}, tiny ${shuffled.tiny}`)

const nowhere = make("nowhere", "export const open = async () => ({ reverse: () => null, label: (lats) => { const none = new Int32Array(lats.length).fill(-1); return { country: none, region: none, town: none } } })")
const calm = run("strips.ts", nowhere)
check("a map without strips passes", calm.status === 0, calm.text.trim().split("\n").at(-1))

// Each rectangle answers as if it were the point `as`.
const PLANTED = [
  { level: "country", south: 61.2, north: 61.4, west: 95, east: 99, as: [55, -110] },
  { level: "region", south: 41.0, north: 41.2, west: -100, east: -98.5, as: [33.0, -83.5] },
  { level: "town", south: 47.4, north: 47.45, west: 2.0, east: 2.4, as: [48.85, 2.35] },
  { level: "country", south: 5.0, north: 6.0, west: 22.1, east: 22.2, as: [55, -110] },
]
const base = process.argv[2] ?? "reverse/final2/1mb"
const planted = make("planted", `import { open as real } from ${JSON.stringify(pathToFileURL(resolve(realpathSync(resolve(root, base, "dist")), "index.js")).href)}
const planted = ${JSON.stringify(PLANTED)}
const at = (lat, lng) => planted.find((p) => lat >= p.south && lat < p.north && lng >= p.west && lng < p.east)?.as ?? [lat, lng]
export const open = async () => {
  const map = await real()
  return {
    reverse: (lat, lng) => map.reverse(...at(lat, lng)),
    label: (lats, lngs) => {
      const moved = Array.from(lats, (lat, i) => at(lat, lngs[i]))
      return map.label(Float64Array.from(moved, (p) => p[0]), Float64Array.from(moved, (p) => p[1]))
    },
  }
}`)
const found = run("strips.ts", planted, "--list")
check(`planted strips fail the check (${base})`, found.status === 1, found.text.trim().split("\n").at(-1))
for (const p of PLANTED) {
  const line = found.text.split("\n").find((l) => l.startsWith(`${p.level} `) && l.includes(`${p.south.toFixed(2)} to ${p.north.toFixed(2)} north, ${p.west.toFixed(2)} to ${p.east.toFixed(2)} east`))
  check(`the planted ${p.level} strip at ${p.south}, ${p.west} is listed`, !!line, line ?? "")
}
process.exit(failed ? 1 : 0)
