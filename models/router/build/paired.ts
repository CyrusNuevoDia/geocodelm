// node models/router/build/paired.ts <tag> <tag> : two runs of join.sh on the same searches: how often each is right, and the searches that only one gets right.
import { readdirSync, readFileSync } from "node:fs"
import { exact } from "../../../evals/stats.ts"

const [a, b] = process.argv.slice(2)
const D = "datasets/packs/again/join"
function load(tag: string, file: string) {
  const text = readFileSync(`${D}/${tag}/${file}`, "utf8")
  // The part before the arrow is the search and its place. A search can stand there twice.
  const wrong = new Map<string, number>()
  for (const line of text.split("\n")) if (/ \(-?\d+\.\d\d,-?\d+\.\d\d\) -> /.test(line)) { const key = line.split(" -> ")[0].trim(); wrong.set(key, (wrong.get(key) ?? 0) + 1) }
  const [, people, towns] = /\s(\d+)\+(\d+)\s*$/m.exec(text) ?? []
  const [, right, all] = /^\s+all\s.*?\((\d+)\/(\d+)\)/m.exec(text) ?? []
  const shares = /^[A-Z]{2}\s+([\d.]+)\s+[\d.]+ to [\d.]+\s+([\d.]+|-)/m.exec(text)
  return { wrong, total: people ? +people + +towns : +all, address: shares ? +shares[1] : NaN, town: shares ? +shares[2] : NaN, right: +right }
}
for (const set of ["judge", "test"]) {
  let onlyA = 0, onlyB = 0, all = 0, wrongA = 0, wrongB = 0
  const lines: string[] = [], means: number[][] = []
  for (const file of readdirSync(`${D}/${a}`).filter((f) => f.startsWith(`${set}-`) && f.endsWith(".txt"))) {
    const [x, y] = [load(a, file), load(b, file)]
    if (!x.total || x.total !== y.total) { console.log(file, "is missing or differs:", x.total, y.total); continue }
    let [bRight, aRight] = [0, 0]
    for (const key of new Set([...x.wrong.keys(), ...y.wrong.keys()])) { const d = (x.wrong.get(key) ?? 0) - (y.wrong.get(key) ?? 0); if (d > 0) bRight += d; else aRight -= d }
    const sum = (m: Map<string, number>) => [...m.values()].reduce((s, n) => s + n, 0)
    const [wa, wb] = [sum(x.wrong), sum(y.wrong)], percent = (w: number) => 100 * (1 - w / x.total)
    onlyA += aRight; onlyB += bRight; all += x.total; wrongA += wa; wrongB += wb
    if (x.total >= 100) means.push(set === "judge" ? [x.address, y.address, x.town, y.town] : [percent(wa), percent(wb)])
    if (x.total >= 100) lines.push(`${file.slice(set.length + 1, -4)} ${set === "judge" ? `${x.address} > ${y.address}, towns ${x.town} > ${y.town}` : `${percent(wa).toFixed(1)} > ${percent(wb).toFixed(1)}`} (${aRight}:${bRight})`)
  }
  const mean = means[0].map((_, k) => (((has) => has.reduce((s, m) => s + m[k], 0) / has.length)(means.filter((m) => m[k] >= 0))).toFixed(1))
  console.log(`\n${set}, ${all} searches: ${a} ${(100 * (1 - wrongA / all)).toFixed(2)}, ${b} ${(100 * (1 - wrongB / all)).toFixed(2)}. Only ${a} right ${onlyA}, only ${b} right ${onlyB}, p ${exact(onlyA, onlyB).toExponential(1)}`)
  console.log(`mean over ${means.length} countries: ${mean.join(" ")}${set === "judge" ? ` (by address ${a}, ${b}, by town ${a}, ${b})` : ` (${a}, ${b})`}`)
  console.log(lines.join(" | "))
}
