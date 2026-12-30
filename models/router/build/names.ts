// node --max-old-space-size=28000 models/router/build/names.ts
// Every name in GeoNames that a search could mean, with the countries it's in, to datasets/packs/router/names.tsv:
//   name (folded)  kind  country:weight ...     weight is 4 * log2 of the people behind it, best first.
// Kinds: C country, R first-level region, D smaller area, P settlement, A airport, S other well-known thing, X code of a region.
import { spawn } from "node:child_process"
import { createReadStream, createWriteStream, readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { fold } from "../src/text.ts"

const KINDS = "CRDPASX"
const names = KINDS.split("").map(() => new Map<string, number | Map<number, number>>())
const codes = readFileSync("datasets/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t")[0]).sort()
const idOf = new Map(codes.map((c, i) => [c, i]))
// One number holds the country and the people, because nearly every name has one country.
const STEP = 256
function add(kind: string, name: string, country: string, people: number) {
  const key = fold(name)
  const id = idOf.get(country)
  if (!key || key.length > 60 || id === undefined) return
  const map = names[KINDS.indexOf(kind)]
  const old = map.get(key)
  const amount = Math.round(people)
  if (old === undefined) map.set(key, amount * STEP + id)
  else if (typeof old === "number") {
    if (old % STEP === id) map.set(key, old + amount * STEP)
    else map.set(key, new Map([[old % STEP, Math.floor(old / STEP)], [id, amount]]))
  } else old.set(id, (old.get(id) ?? 0) + amount)
}

/** How likely people are to use another name, beside the main one. GeoNames writes names spelled out by machine from other scripts in small letters. */
const OWN: [RegExp, string][] = [[/[\u0400-\u052f]/, "RU UA BY BG RS MK KZ KG TJ MN ME BA MD UZ"], [/[\u0370-\u03ff]/, "GR CY"], [/[\u0590-\u05ff]/, "IL PS"], [/[\u0600-\u06ff]/, "EG SA IR IQ SY JO LB AE KW QA BH OM YE LY TN DZ MA SD PK AF PS IL MR"], [/[\u3040-\u30ff]/, "JP"], [/[\u4e00-\u9fff]/, "CN TW HK MO JP SG KR"], [/[\uac00-\ud7af]/, "KR KP"], [/[\u0e00-\u0e7f]/, "TH"], [/[\u0900-\u097f]/, "IN NP"], [/[\u0980-\u0dff]/, "IN BD LK"], [/[\u10a0-\u10ff]/, "GE"], [/[\u0530-\u058f]/, "AM"]]
function likely(name: string, country: string) {
  if (/^[A-Z]{3,4}$/.test(name)) return 0.02 // mostly codes of airports
  if (/^[a-z]/.test(name) && !/['’]/.test(name.slice(0, 3))) return 0.01
  if (!/[^\u0000-\u024f\u1e00-\u1eff\u2000-\u206f\u02b0-\u036f]/.test(name)) return 0.5
  const script = OWN.find(([sign]) => sign.test(name))
  if (script?.[1].includes(country)) return 0.5
  return script && /[\u0400-\u052f\u3040-\u30ff\u4e00-\u9fff\u0600-\u06ff\u0370-\u03ff\uac00-\ud7af]/.test(name) ? 0.08 : 0.02
}

const unzip = spawn("unzip", ["-p", "datasets/geonames-all/allCountries.zip"])
const LEVEL: Record<string, number> = { ADM1: 300_000, ADM2: 30_000, ADM3: 3_000, ADM4: 1_000 }
let read = 0
for await (const line of createInterface({ input: unzip.stdout })) {
  read++
  const c = line.split("\t")
  const [kind, code, country, population] = [c[6], c[7], c[8], +c[14] || 0]
  if (!country) continue
  let as = "", people = 0
  if (kind === "P") {
    if (/^PPL(Q|W|H|CH)$/.test(code)) continue
    as = "P"
    people = population || (/^PPLA/.test(code) ? 3000 : 150)
  } else if (kind === "A") {
    if (/^PCL/.test(code)) { as = "C"; people = Math.max(population, 10_000) }
    else if (code in LEVEL) { as = code === "ADM1" ? "R" : "D"; people = Math.max(population, LEVEL[code]) }
    else continue
  } else if (code === "AIRP") { as = "A"; people = c[3] ? 20_000 : 500 }
  else {
    const known = c[3] ? c[3].split(",").length : 0
    if (known < 3) continue
    as = "S"
    people = 300 * known
  }
  add(as, c[1], country, people)
  if (c[2] !== c[1]) add(as, c[2], country, people)
  if (c[3]) for (const other of new Set(c[3].split(","))) if (other !== c[1] && other !== c[2]) add(as, other, country, people * likely(other, country))
}
console.log("features read", read)
const seen = new Set<string>()
for await (const line of createInterface({ input: createReadStream("datasets/geonames-postcodes/allCountries.txt") })) {
  const c = line.split("\t")
  if (!seen.has(`${c[0]} ${c[2]}`)) { seen.add(`${c[0]} ${c[2]}`); add("P", c[2], c[0], 150) }
  for (const [name, code, people] of [[c[3], c[4], 300_000], [c[5], c[6], 30_000], [c[7], c[8], 3000]] as const) {
    if (name && !seen.has(`${c[0]} ${name}`)) { seen.add(`${c[0]} ${name}`); add(people === 300_000 ? "R" : "D", name, c[0], people) }
    if (/^[A-Z]{2,4}$/.test(code) && !seen.has(`${c[0]} x ${code}`)) { seen.add(`${c[0]} x ${code}`); add("X", code, c[0], people) }
  }
}
const out = createWriteStream("datasets/packs/router/names.tsv")
for (const [i, map] of names.entries()) {
  let pairs = 0, single = 0
  for (const [key, value] of map) {
    const list = typeof value === "number" ? [[value % STEP, Math.floor(value / STEP)]] : [...value]
    list.sort((a, b) => b[1] - a[1])
    pairs += list.length
    if (list.length === 1) single++
    const row = `${key}\t${KINDS[i]}\t${list.map(([id, n]) => `${codes[id]}:${Math.round(4 * Math.log2(n + 1))}`).join(" ")}\n`
    if (!out.write(row)) await new Promise((r) => out.once("drain", r))
  }
  console.log(KINDS[i], "names", map.size, "in one country", single, "pairs", pairs)
}
await new Promise((r) => out.end(r))
