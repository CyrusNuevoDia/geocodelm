// node extras/zones/test/prove.ts
//
// Proves the test can fail, by scoring made-up packages with the real command: one that knows every tuning answer,
// one that knows none, and some that are wrong in known ways. Never touches the held half.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { clock, data, loadRows, rules } from "./rows.ts"

let failed = 0
const expect = (what: string, ok: boolean) => { console.log(ok ? "ok    " : "FAILED", what); failed += +!ok }

const scratch = mkdtempSync(resolve(tmpdir(), "zones-"))
const score = (name: string, code: string, ...flags: string[]) => {
  mkdirSync(`${scratch}/${name}/dist`, { recursive: true })
  writeFileSync(`${scratch}/${name}/dist/index.js`, code)
  const { status, stdout, stderr } = spawnSync(process.execPath, [resolve(import.meta.dirname, "score.ts"), `${scratch}/${name}`, ...flags], { encoding: "utf8", maxBuffer: 1 << 28 })
  const table = new Map([...stdout.matchAll(/^│ (.+?) +│ (\d+) +│ ([\d.]+) +│ [^│]+│ ([\d.]+) /gm)].map(([, kind, , zone, time]) => [kind, [+zone, +time]]))
  console.log(name, status === 0 ? JSON.stringify(Object.fromEntries(table)) : `exit ${status}`)
  return { status, stderr, scores: [...table.values()].flat(), table }
}

const rows = loadRows("tune")
const answers = JSON.stringify(Object.fromEntries(rows.map((r) => [r.text ?? `${r.lat},${r.lng}`, r.zones[0]])))
const knowing = (change: string) => `const answers = ${answers}, change = ${change}
export const open = async () => ({ reverse: (lat, lng) => ({ timezone: change(answers[lat + "," + lng]) }), forward: (text) => ({ lat: 0, lng: 0, timezone: change(answers[text]) }) })`

const perfect = score("perfect", knowing("(zone) => zone"))
expect("a perfect answerer scores 100 on all 7 kinds, both columns", perfect.scores.length === 14 && perfect.scores.every((x) => x === 100))
const empty = score("empty", "export const open = async () => ({ reverse: () => null, forward: () => null })")
expect("an empty one scores 0, and 100 at sea, where no answer is right", empty.table.size === 7 && [...empty.table].every(([kind, both]) => both.every((x) => x === (kind === "sea" ? 100 : 0))))
const offsets = score("offsets", knowing(`(zone) => new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).format(0).split("GMT")[1] || "+00:00"`))
expect("bare offsets are no zones: 0 everywhere", offsets.scores.length === 14 && offsets.scores.every((x) => x === 0))
const renamed = score("renamed", knowing(`(zone) => ({ "Asia/Kolkata": "Asia/Calcutta", "America/New_York": "US/Eastern", "Europe/Berlin": "Europe/Oslo", "Asia/Shanghai": "PRC", "Asia/Kathmandu": "Asia/Katmandu" })[zone] ?? zone`))
expect("old names and links score 100", renamed.scores.every((x) => x === 100))
const neighbour = score("neighbour", knowing(`(zone) => zone === "Europe/Berlin" ? "Europe/Vienna" : zone === "Asia/Kolkata" ? "Asia/Karachi" : zone`))
const share = (zone: string) => rows.filter((r) => r.kind === "even" && r.zones[0] === zone).length / rows.filter((r) => r.kind === "even").length
const near = (a: number, b: number) => Math.abs(a - b) < 0.1
const [zoneRight, clockRight] = neighbour.table.get("even") ?? []
expect("Vienna for Berlin loses the zone but not the clock, Karachi for Kolkata loses both", near(zoneRight, 100 * (1 - share("Europe/Berlin") - share("Asia/Kolkata"))) && near(clockRight, 100 * (1 - share("Asia/Kolkata"))))
expect("a package can't read the answers", score("thief", `import { readFileSync } from "node:fs"\nreadFileSync(${JSON.stringify(`${data}/zones/test/tune.jsonl`)})\nexport const open = async () => ({ reverse: () => null })`).stderr.includes("ERR_ACCESS_DENIED"))
expect("--held refuses to list misses", score("empty", "export const open = async () => ({ reverse: () => null })", "--held", "--misses").status === 2)

const same = [["Asia/Kolkata", "Asia/Calcutta"], ["Europe/Oslo", "Europe/Berlin"], ["America/Phoenix", "America/Creston"], ["Asia/Dubai", "Etc/GMT-4"]]
const different = [["America/New_York", "America/Toronto"], ["America/New_York", "America/Indiana/Indianapolis"], ["Europe/Berlin", "Europe/Vienna"], ["America/Denver", "America/Phoenix"], ["Asia/Bangkok", "Asia/Ho_Chi_Minh"]]
expect("same rules since 1970", same.every(([a, b]) => rules(a) && rules(a) === rules(b)))
expect("different rules since 1970", different.every(([a, b]) => rules(a) && rules(b) && rules(a) !== rules(b)))
expect("unknown names have no rules", ["Mars/Olympus", "+05:30", "", "GMT+25"].every((z) => !rules(z) && !clock(z)))
// Temporal gave the offsets above. Intl is another reader of the same tables.
const names = [...new Set(rows.flatMap((r) => r.zones))]
const byIntl = (zone: string) => ["2027-01-01T00:00Z", "2027-07-01T00:00Z"].map((t) => new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).format(new Date(t)).split("GMT")[1] || "+00:00").join()
expect(`2027 clocks of all ${names.length} zones agree with Intl`, names.every((zone) => byIntl(zone) === clock(zone)))

rmSync(scratch, { recursive: true })
process.exit(failed ? 1 : 0)
