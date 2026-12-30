// node evals/world/score.ts <package folder or module.ts> <searches.jsonl> [--given] [--misses] [--save=<file>]
//
// Scores a geocoder on one file of the world test. --misses lists wrong answers and refuses files that are only for scoring.
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { distanceKm } from "../places.ts"
import { wilson } from "../stats.ts"

type Row = { query: string; kind: string; country: string; lat: number; lng: number; km: number; source: string; doubt: string | null; check?: boolean }
const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), [target, file] = args.filter((a) => !a.startsWith("--"))
const given = flags.includes("--given"), save = flags.find((f) => f.startsWith("--save="))?.slice(7)
if (!file || !existsSync(file)) throw Error("usage: node evals/world/score.ts <package folder or module.ts> <searches.jsonl> [--given] [--misses] [--save=<file>]")
if (flags.includes("--misses") && !file.includes("tuning")) throw Error("Only tuning files may be read")

const users = new Map<string, number>(JSON.parse(readFileSync("datasets/world/users.json", "utf8")).map((u: { country: string; users: number }) => [u.country, u.users]))
users.set("TW", 21_700_000)
const rows: Row[] = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l))
type Hit = { lat: number; lng: number; name: string; region?: string; country: string; confidence?: number } | null

// Each process loads its own files, so the searches are cut by country and not by line.
const PROCESSES = 4
const SHARE = process.env.SHARE
const mine = (r: Row) => SHARE === undefined || parseInt(createHash("sha256").update(r.country).digest("hex").slice(0, 6), 16) % PROCESSES === +SHARE
if (SHARE !== undefined) {
  const module = await import(pathToFileURL(resolve(target, target.endsWith(".ts") ? "" : "dist/index.js")).href)
  const geocode = module.geocode ?? (await module.open()).forward
  const out: [number, Hit][] = []
  for (const [i, r] of rows.entries()) if (mine(r)) out.push([i, await geocode(r.query, given ? { country: r.country } : undefined)])
  await new Promise((done) => process.stdout.write(JSON.stringify(out), done))
  process.exit()
}
const answers: Hit[] = Array(rows.length).fill(null)
let answered = 0
await Promise.all(Array.from({ length: PROCESSES }, (_, n) => promisify(execFile)(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { env: { ...process.env, SHARE: `${n}` }, maxBuffer: 1e9 })
  .then(({ stdout }) => { for (const [i, hit] of JSON.parse(stdout) as [number, Hit][]) { answers[i] = hit; answered++ } })))
if (answered !== rows.length) throw Error(`${answered} of ${rows.length} searches came back`)
const right = rows.map((r, i) => !!answers[i] && distanceKm(answers[i].lat, answers[i].lng, r.lat, r.lng) <= r.km)
const share = (list: number[]) => list.filter((i) => right[i]).length / list.length
const all = rows.map((_, i) => i)
const by = (of: (r: Row) => string) => Object.entries(Object.groupBy(all, (i) => of(rows[i]))) as [string, number[]][]
const line = (name: string, list: number[]) => {
  const n = list.filter((i) => right[i]).length
  return `  ${name.padEnd(26)} ${((100 * n) / list.length).toFixed(1).padStart(5)}%  (${n}/${list.length})  ${wilson(n, list.length)}`
}
/** Every country counts as much as it has internet users, whatever number of searches it has. */
const weighted = (list: [string, number[]][]) => {
  const total = list.reduce((sum, [c]) => sum + (users.get(c) ?? 0), 0)
  return list.reduce((sum, [c, at]) => sum + share(at) * (users.get(c) ?? 0), 0) / total
}
const countries = by((r) => r.country).sort((a, b) => (users.get(b[0]) ?? 0) - (users.get(a[0]) ?? 0))
const script = (s: string) => ["Han", "Hiragana", "Katakana", "Hangul", "Arabic", "Cyrillic", "Devanagari", "Thai", "Greek", "Bengali", "Hebrew"].find((x) => new RegExp(`\\p{Script=${x}}`, "u").test(s)) ?? "Latin"
console.log(`${target} on ${file}${given ? ", country given" : ""}\n  weighted by internet users  ${(100 * weighted(countries)).toFixed(1)}%`)
const clear = all.filter((i) => !rows[i].doubt)
console.log(line("all searches", all))
console.log(line("with a clear right answer", clear))
console.log(`  the same, by users          ${(100 * weighted(Object.entries(Object.groupBy(clear, (i) => rows[i].country)) as [string, number[]][])).toFixed(1)}%`)
for (const [name, of] of [["kind", (r: Row) => r.kind], ["script", (r: Row) => script(r.query)], ["source", (r: Row) => r.source], ["right answer", (r: Row) => r.doubt ?? "clear"], ...(rows[0].check === undefined ? [] : [["use", (r: Row) => (r.check ? "towns no training saw" : "towns the router may have seen")]])] as [string, (r: Row) => string][])
  console.log(` by ${name}\n${by(of).sort((a, b) => b[1].length - a[1].length).map(([k, at]) => line(k, at)).join("\n")}`)
console.log(` by country, most internet users first\n${countries.slice(0, 40).map(([c, at]) => line(c, at)).join("\n")}`)
if (flags.includes("--misses")) for (const i of all) if (!right[i]) {
  const hit = answers[i]
  console.log(`MISS ${rows[i].doubt ? "doubt " : ""}${rows[i].country} ${rows[i].kind} | ${rows[i].query} -> ${hit ? `${hit.name}, ${hit.region}, ${hit.country} ${hit.confidence}` : "nothing"} | ${rows[i].lat},${rows[i].lng}`)
}
if (save) writeFileSync(save, JSON.stringify(right.map(Number)))
