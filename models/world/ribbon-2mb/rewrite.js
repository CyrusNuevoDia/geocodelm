import fs from "node:fs"
import { fold } from "./common.js"
const read = (file) =>
  fs
    .readFileSync("../../../../datasets/train/" + file + ".jsonl", "utf8")
    .trim()
    .split("\n")
    .map((x) => JSON.parse(x))
let P = new Map(read("places").map((p) => [p.id, fold(p.name)]))
const freq = new Map()
for (const { id, text } of read("aliases")) {
  const a = fold(text),
    b = P.get(id)
  if (!/^[a-z]+$/.test(a) || a === b || !b) continue
  let i = 0,
    h = 0
  while (a[i] === b[i]) i++
  while (h < Math.min(a.length, b.length) - i && a[a.length - h - 1] === b[b.length - h - 1]) h++
  if (i + h < 3) continue
  const k = (i ? "" : "^") + a.slice(i, a.length - h) + (h ? "" : "$") + ":" + b.slice(i, b.length - h)
  if (k.length <= 20) freq.set(k, (freq.get(k) || 0) + 1)
}
let rules = [...freq].sort((a, b) => b[1] - a[1]).slice(0, 530)
fs.writeFileSync("rules.json", JSON.stringify(rules.map(([s]) => s.split(":"))))
