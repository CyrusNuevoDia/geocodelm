// node models/router/build/packages.ts <package folder>... : how often a finished package's answer lies in the right country, tuning rows.
import { readFileSync, writeFileSync } from "node:fs"
import { ask } from "../../../evals/ask.ts"

type Row = { set: string; group: string; kind: string; query: string; country: string }
const rows: Row[] = readFileSync("datasets/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r: Row) => r.country)
const packages = process.argv.slice(2)
const answers = await Promise.all(packages.map((dir) => ask<{ country: string } | null>(dir, rows.map((r) => ({ kind: "forward", query: r.query })), 4, false)))
const line = (label: string, of: number[]) =>
  console.log(label.padEnd(58), String(of.length).padStart(5), ...answers.map((a) => ((100 * of.filter((i) => a.results[i].hit?.country === rows[i].country).length) / of.length).toFixed(1).padStart(7)))
console.log("right country, % of", rows.length, "tuning searches:", packages.join("  "))
const groups = Map.groupBy(rows.keys(), (i) => `${rows[i].set} ${rows[i].group}`)
for (const [group, of] of groups) {
  const kinds = Map.groupBy(of, (i) => rows[i].kind)
  for (const [kind, these] of kinds) line(`  ${kind}`, these)
  line(group, of)
  const mean = answers.map((a) => (100 * [...kinds.values()].reduce((sum, these) => sum + these.filter((i) => a.results[i].hit?.country === rows[i].country).length / these.length, 0)) / kinds.size)
  console.log(`${group}, mean over kinds`.padEnd(64), ...mean.map((m) => m.toFixed(1).padStart(7)))
}
