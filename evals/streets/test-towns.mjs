// Synthetic retrieval checks only. The gazetteer includes the places queried
// here. Splits use disjoint GeoNames IDs and folded query text.
// node evals/streets/test-towns.mjs datasets/streets/scratch/towns [tune|eval]
import assert from "node:assert/strict"
import { readFileSync, statSync } from "node:fs"
import { cpus } from "node:os"
import { join } from "node:path"
import { foldSuggest } from "../../models/autocomplete/index.ts"
import { openTowns } from "./towns.mjs"

const [, , dir = "datasets/streets/scratch/towns", split = "tune"] = process.argv
assert(["tune", "eval"].includes(split))
const start = performance.now()
const { search, country, near } = openTowns(dir)
const openMs = performance.now() - start
let seed = 73
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor(seed * n / 2 ** 32)
}

const rows = file => readFileSync(`datasets/geonames/${file}.txt`, "utf8").trimEnd().split("\n").filter(l => l && !l.startsWith("#"))
const countries = new Map(rows("countryInfo").map(l => l.split("\t")).map(r => [r[0], r[4]]))
for (const [cc, name] of countries) assert.equal(country(name), cc)
function oneEdit(s) {
  const i = random(s.length - 1), first = s.slice(0, i), rest = s.slice(i + 1)
  let letter = String.fromCharCode(97 + random(26))
  switch (random(4)) {
    case 0:
      if (s[i].toLowerCase() !== s[i + 1].toLowerCase()) return first + s[i + 1] + s[i] + rest.slice(1)
      break
    case 1: return first + letter + s.slice(i)
    case 2: return first + rest
  }
  if (letter === s[i].toLowerCase()) letter = letter === "a" ? "b" : "a"
  return first + letter + rest
}

function within5km(a, b) {
  const d = Math.PI / 180
  return Math.sin((a.lat - b.lat) * d / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) *
    Math.sin((a.lon - b.lon) * d / 2) ** 2 <= Math.sin(5 / 12742) ** 2
}
const settlements = rows("cities500")
const regions = new Map(rows("admin1CodesASCII").map(l => l.split("\t").slice(0, 2)))

function queries(odd, sample, exclude) {
  const pool = settlements.filter(l => parseInt(l) % 2 === odd)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }

  const cases = new Map()
  function add(kind, text, point) {
    if (!cases.has(kind)) cases.set(kind, [])
    const group = cases.get(kind)
    if (group.length < sample && !exclude.has(foldSuggest(text).replaceAll(" ", ""))) group.push({ text, point })
  }

  for (const line of pool) {
    const [, name, ascii, alt, lat, lon,,, cc,, state,,,, population] = line.split("\t")
    const point = { lat: +lat, lon: +lon }
    add("country", name + ", " + countries.get(cc), point)
    add("iso", name + " " + cc, point)
    add("bare", name, point)
    const region = regions.get(cc + "." + state)
    if (region) add("region", [name, region, countries.get(cc)].join(", "), point)
    const big = +population >= 100000
    if (big) add("big", name, point)
    const folded = foldSuggest(name)
    const variants = alt.split(",").filter(s => s && foldSuggest(s) !== folded)
    if (variants.length) add("variant", variants[random(variants.length)], point)
    const local = variants.find(s => /^[^\p{Script=Latin}]{4,}$/u.test(s))
    if (local) add("localPrefix", local.slice(0, -1), point)
    const codes = variants.filter(s => /^[A-Z]{2,3}$/.test(s))
    if (codes.length) add("abbreviation", codes[random(codes.length)], point)
    if (/^[a-zA-Z]{6,}$/.test(ascii)) {
      const typo = oneEdit(ascii)
      add("typo", typo, point)
      add("typoCountry", typo + ", " + countries.get(cc), point)
      if (big) add("bigTypo", typo, point)
    }
    if (name.length >= 4) {
      const prefix = name.slice(0, 3 + random(Math.min(5, name.length - 3)))
      add("prefix", prefix, point)
      if (big) add("bigPrefix", prefix, point)
    }
    if (cases.size === 13 && [...cases.values()].every(g => g.length === sample)) break
  }

  const token = (alphabet, n) => Array.from({ length: n }, () => alphabet[random(alphabet.length)]).join("")
  for (let i = 0; i < sample; i++) {
    add("random", token("abcdefghijklmnopqrstuvwxyz", 5 + random(8)))
    add("invented", Array.from({ length: 3 + random(3) }, () => token("bcdfghjklmnprstvyz", 1) + token("aeiou", 1)).join(""))
    add("nonsense", token("abcdefghijklmnopqrst", 5) + " " + token("abcdefghijklmnopqrst", 5))
  }

  for (const { text } of cases.get("bare")) add("misleading", "cancel subscription in " + text)
  return cases
}

const tune = queries(0, 500, new Set())
const used = new Set([...tune.values()].flat().map(({ text }) => foldSuggest(text).replaceAll(" ", "")))
seed = 801
const cases = split === "tune" ? tune : queries(1, 1500, used)
let reverse = 0
for (const { point } of cases.get("bare")) {
  const hit = near(point.lon, point.lat)
  if (hit.distanceKm < 0.001 && within5km(hit, point)) reverse++
}
assert.equal(reverse, cases.get("bare").length)
assert.deepEqual(search(""), [])
assert.deepEqual(search("1234567"), [])

const timings = [], results = {}
for (const [kind, group] of cases) {
  let top1 = 0, top5 = 0, returned = 0
  const elapsed = []
  for (const { text, point } of group) {
    const begin = performance.now()
    const hits = search(text)
    elapsed.push(performance.now() - begin)
    if (hits.length) returned++
    if (!point) continue
    const rank = hits.findIndex(hit => within5km(hit, point))
    if (rank === 0) top1++
    if (rank >= 0) top5++
  }
  elapsed.sort((a, b) => a - b)
  timings.push(...elapsed)
  results[kind] = { n: group.length, ...(group[0].point ? { top1, top5 } : {}), returned,
    p50Ms: elapsed[Math.floor(elapsed.length / 2)], p95Ms: elapsed[Math.floor(elapsed.length * 0.95)] }
}
timings.sort((a, b) => a - b)
console.log(JSON.stringify({ split, node: process.version, cpu: cpus()[0].model, bytes: statSync(join(dir, "towns.zst")).size,
  openMs, reverse, p50Ms: timings[Math.floor(timings.length / 2)], p95Ms: timings[Math.floor(timings.length * 0.95)], results }, null, 2))
