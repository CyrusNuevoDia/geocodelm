import fs from "node:fs"
import { fold } from "./common.js"
import { respell, romanize, variants } from "./script.js"
const read = (n) => fs.readFileSync("../../../../datasets/" + n, "utf8").trimEnd().split("\n")
let ps = read("train/places.jsonl").map((l) => JSON.parse(l)),
  ids = new Map(ps.map((p, i) => [p.id, i])),
  canon = new Set(ps.map((p) => fold(p.name))),
  aliases = new Map()
for (let l of read("geonames/cities500.txt")) {
  let [id, , , a] = l.split("\t"), i = ids.get(+id)
  if (i === undefined) continue
  for (let name of a.split(",")) {
    let k = fold(name)
    if (k && !canon.has(k) && (!aliases.has(k) || aliases.get(k) > i)) aliases.set(k, i)
  }
}
let stats = {}, out = [], inferred = []
for (let [k, i] of aliases) {
  let target = fold(ps[i].name),
    latin = /^[a-z]+$/.test(k),
    kind = latin ? "latin" : /^[а-яёіїє]+$/u.test(k) ? "cyr" : /\p{Script=Han}/u.test(k) ? "han" : "other",
    result = "store"
  function test(s) {
    if (s === target) result = "rule"
    return canon.has(s)
  }
  if (latin) {
    let p = 0, t = 0
    while (k[p] === target[p]) p++
    while (t < Math.min(k.length, target.length) - p && k.at(-1 - t) === target.at(-1 - t)) t++
    if (Math.max(k.length, target.length) - p - t <= 1) result = "edit"
  }
  if (result === "store") { for (let s of variants(k)) if (test(s)) break }
  if (result === "store") {
    if (latin) respell(k, test)
    else romanize(k, test)
  }
  let key = kind + "-" + result
  stats[key] = (stats[key] || 0) + 1
  if (result === "store") out.push([k, i])
  else inferred.push([k, i])
}
console.log(stats)
fs.writeFileSync("residual.json", JSON.stringify(out.sort((a, b) => a[1] - b[1])))

fs.writeFileSync("inferred.json", JSON.stringify(inferred))
