// In the cloud: node forward/final/villages.ts <package folder> <store.bin> [store.bin...]   What would a store of villages do for a package, and when should it be asked?
//
// Asks the package and each store everything that's for tuning, then replays rules over the answers: below which confidence a store is
// asked, how much its answers count, and how many everyday words a search may have. A release package gets blanks and real searches only,
// because dev-large asks for names that it holds: pass "release" first.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { cases, isHeld, moreCases } from "../../bench/cases.ts"
import { fold } from "../../bench/noise.ts"
import { distanceKm, loadRegions } from "../../bench/places.ts"
import { exact, meanOfGroups, percent } from "../../bench/stats.ts"
import { ask } from "../both/src/elsewhere.ts"
import { everyday } from "../both/src/everyday.ts"
import { open as openStore } from "../places/reader.ts"

type Search = { set: "dev" | "blank" | "added" | "first" | "more"; group: string; text: string; weight?: number; lat?: number; lng?: number; km: number }
type Seen = { sure: number; right: boolean; common: number; words: number; stores: ({ sure: number; right: boolean } | null)[] }

const SHARDS = 24
const args = process.argv.slice(2)
const shard = process.env.SHARD
const release = args[0] === "release" && !!args.shift()
const [folder, ...stores] = args
const json = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, "../../bench", path), "utf8"))

function searches(): Search[] {
  const dev: Search[] = release ? [] : readFileSync("data/bench/dev-large.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind !== "reverse").map((r) => ({ set: "dev", group: `${r.kind}/${r.sample}`, text: r.query, weight: r.weight, lat: r.lat, lng: r.lng, km: 25 }))
  // Without dev-large, the cut-off comes from the invented names in dev, which nobody holds.
  if (release) for (const l of readFileSync("data/bench/dev.jsonl", "utf8").trimEnd().split("\n")) { const r = JSON.parse(l); if (r.kind === "fake") dev.push({ set: "dev", group: "fake/", text: r.query, km: 25 }) }
  const tuning = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 0
  const blanks = [["blank", json("blanks.json")], ["added", json("blanks-more.json")]].flatMap(([set, { nonplaces, places }]) => [
    ...nonplaces.map((b: any) => ({ set, group: "no", text: b.text, km: 25 })), ...places.map((b: any) => ({ set, group: "yes", text: b.text, lat: b.lat, lng: b.lng, km: 25 })),
  ]).filter((b) => tuning(b.text))
  const real = [...cases.map((c) => ["first", c] as const), ...moreCases().map((c) => ["more", c] as const)].filter(([, c]) => !isHeld(c.query) && !c.kind.startsWith("reverse"))
  return [...dev, ...blanks, ...real.map(([set, c]) => ({ set, group: c.kind, text: c.query, ...c.truth }) as Search)]
}

if (shard !== undefined) {
  const { open } = await import(pathToFileURL(resolve(folder, "dist/index.js")).href)
  const geocoder = await open()
  const finds = stores.map((s) => openStore(new Uint8Array(readFileSync(s))).find)
  const regions = loadRegions()
  const near = (r: Search, h: { lat: number; lng: number } | null) => !!h && r.lat !== undefined && distanceKm(r.lat, r.lng!, h.lat, h.lng) <= r.km
  const seen = searches().filter((_, i) => i % SHARDS === +shard).map((r): Seen => {
    const hit = geocoder.forward(r.text)
    const marks = everyday(r.text)
    return {
      sure: hit?.confidence ?? 0, right: near(r, hit), common: marks.reduce((a, b) => a + b, 0) / Math.max(1, marks.length), words: r.text.split(/[,;(]/)[0].trim().split(/\s+/).length,
      stores: finds.map((find) => { const f = ask(find, r.text, (code) => regions.get(code)); return f && { sure: f.sure, right: near(r, f) } }),
    }
  })
  writeFileSync(`/tmp/seen.${shard}.json`, JSON.stringify(seen))
  process.exit()
}

await Promise.all(Array.from({ length: SHARDS }, (_, i) => new Promise<void>((done, fail) => spawn(process.execPath, ["--max-old-space-size=3000", import.meta.filename, ...(release ? ["release"] : []), ...args], { env: { ...process.env, SHARD: String(i) }, stdio: "inherit" }).on("exit", (code) => (code ? fail(Error(`part ${i} failed`)) : done())))))
const rows = searches()
const parts = Array.from({ length: SHARDS }, (_, i) => JSON.parse(readFileSync(`/tmp/seen.${i}.json`, "utf8")) as Seen[])
const seen = rows.map((_, i) => parts[i % SHARDS][Math.floor(i / SHARDS)])

type Rule = { store: number; doubt: number; trust: number; common: number; words: number }
function replay(rule?: Rule) {
  const answers = seen.map((s) => {
    const other = rule && s.sure < rule.doubt && s.common <= rule.common && s.words <= rule.words ? s.stores[rule.store] : null
    return other ? { sure: other.sure * rule!.trust, right: other.right } : s
  })
  const fakes = answers.filter((_, i) => rows[i].group.startsWith("fake")).map((a) => a.sure).sort((a, b) => b - a)
  const cutoff = fakes[Math.floor(fakes.length * 0.05)]
  // Real searches take any answer, however unsure, as bench/outside.ts does.
  const right = answers.map((a, i) => a.right && (rows[i].set === "first" || rows[i].set === "more" || a.sure > cutoff))
  const count = (set: string, group: string, hits: (i: number) => boolean) => rows.reduce((n, r, i) => n + +(r.set === set && r.group === group && hits(i)), 0)
  const mean = (kept: (r: Search) => boolean) => percent(meanOfGroups(rows.flatMap((r, i) => (kept(r) ? [{ group: r.group, item: "", value: +right[i], weight: r.weight }] : []))))
  const isDev = (r: Search) => r.set === "dev" && !r.group.startsWith("fake")
  return {
    right,
    line: {
      ...(release ? {} : { dev: +(100 * meanOfGroups(rows.flatMap((r, i) => (isDev(r) ? [{ group: r.group, item: "", value: +right[i], weight: r.weight }] : [])))).toFixed(2) }),
      "first 441": rows.reduce((n, r, i) => n + +(r.set === "first" && right[i]), 0),
      "all real": rows.reduce((n, r, i) => n + +((r.set === "first" || r.set === "more") && right[i]), 0),
      "real, over kinds": mean((r) => (r.set === "first" || r.set === "more") && !["region", "French address, postcode only"].includes(r.group)),
      "non-places": count("blank", "no", (i) => answers[i].sure > cutoff), "added": count("added", "no", (i) => answers[i].sure > cutoff),
      "places": count("blank", "yes", (i) => right[i]), "added places": count("added", "yes", (i) => right[i]), cutoff: +cutoff.toFixed(3),
    },
  }
}
const none = replay()
const table: Record<string, any> = { "no villages": none.line }
stores.forEach((path, store) => {
  for (const [doubt, trust, common, words] of [[0.5, 0.5, 1, 99], [0.5, 0.5, 0, 99], [0.35, 0.5, 0, 99], [0.2, 0.5, 0, 99], [0.1, 0.5, 0, 99], [0.05, 0.5, 0, 99], [0.1, 0.1, 0, 99]]) {

    const { line, right } = replay({ store, doubt, trust, common, words })
    const [won, lost] = [1, 0].map((side) => right.filter((r, i) => +r === side && +none.right[i] !== side && rows[i].set === "dev").length)
    table[`${path.split("/").at(-1)!.replace(".bin", "")} doubt ${doubt} trust ${trust} common ${common} words ${words}`] = { ...line, "dev won": won, "lost": lost, p: +exact(won, lost).toFixed(4) }
  }
})
console.log(`${folder}, ${rows.length} searches: ${rows.filter((r) => r.set === "blank" && r.group === "no").length} non-places, ${rows.filter((r) => r.set === "added" && r.group === "no").length} added, ${rows.filter((r) => r.set === "blank" && r.group === "yes").length} places, ${rows.filter((r) => r.set === "added" && r.group === "yes").length} added`)
console.table(table)
