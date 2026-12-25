// node --max-old-space-size=16000 train/prep.ts   ->   work/*.bin for train/*.py
//
// Text is normalised and tokenised here, so Python never has to agree with JS about Unicode.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { heldOut, loadTrain, random, spellings } from "../places.ts"
import { fold, normaliseName, normaliseQuery, regionText } from "../src/text.ts"
import { typo } from "../../../bench/noise.ts"
import { hintedAlias, longSearches } from "./long.ts"

const MAX = 64
const work = new URL("../work/", import.meta.url)
mkdirSync(work, { recursive: true })
const { places, aliases } = loadTrain()
const placeById = new Map(places.map((p, i) => [p.id, i]))

// The most populous place with a string owns it, as in the benchmark.
const owner = new Map<string, number>()
const claim = (s: string, i: number) => {
  const held = owner.get(s)
  if (s && (held === undefined || places[held].population < places[i].population)) owner.set(s, i)
}
places.forEach((p, i) => { for (const s of new Set([fold(p.name), fold(p.ascii), ...spellings(p.name)])) { claim(s, i); claim(`${p.country}:${s}`, i) } })
for (const a of aliases) { claim(fold(a.text), a.place); claim(`${places[a.place].country}:${fold(a.text)}`, a.place) }

const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const isCode = (s: string) => /^[A-Z]{2,4}$/.test(s)

/** Invented names from a letter model of real ones. `order` 3 matches the benchmark's recipe. */
function fakes(sources: string[], order: number, count: number, next: () => number) {
  const follow = new Map<string, string[]>()
  for (const source of sources) {
    const s = [..."^".repeat(order), ...source, "$"]
    for (let i = order; i < s.length; i++) {
      const context = s.slice(i - order, i).join("")
      const options = follow.get(context)
      if (options) options.push(s[i])
      else follow.set(context, [s[i]])
    }
  }
  const out = new Set<string>()
  while (out.size < count) {
    const s = [..."^".repeat(order)]
    while (s.at(-1) !== "$" && s.length < 30) {
      const options = follow.get(s.slice(-order).join(""))!
      s.push(options[Math.floor(next() * options.length)])
    }
    const name = s.slice(order).join("").replace("$", "")
    if (name.length >= 6 && !owner.has(fold(name))) out.add(name)
  }
  return [...out]
}

type Row = { text: string; place: number; kind: number }
const KIND = { name: 0, latin: 1, other: 2, typo: 3, fake: 4, fakeOther: 5, code: 6, hinted: 7, messy: 8, long: 9 }
const train: Row[] = []
const validation: Row[] = []
/** Training names of each place besides its own. */
const others = new Map<number, string[]>()
for (const a of aliases) {
  const folded = fold(a.text)
  if (folded.length < 2 || owner.get(folded) !== a.place || [fold(places[a.place].ascii), ...spellings(places[a.place].name)].includes(folded)) continue
  const row = { text: normaliseQuery(a.text), place: a.place, kind: isCode(a.text) ? KIND.code : isLatin(a.text) ? KIND.latin : KIND.other }
  // Airport-style codes can only be memorised, so they never validate anything.
  if (row.text) (heldOut(folded) && row.kind !== KIND.code ? validation : train).push(row)
  if (row.kind !== KIND.code && !heldOut(folded)) others.get(a.place)?.push(a.text) ?? others.set(a.place, [a.text])
}
const winners = places.map((p, i) => ({ s: fold(p.ascii), i })).filter(({ s, i }) => owner.get(s) === i)
for (const { s, i } of winners) train.push({ text: s, place: i, kind: KIND.name })
places.forEach((p, i) => { const s = normaliseQuery(p.name); if (/[^\x00-\x7f]/.test(p.name) && s !== fold(p.ascii) && owner.get(fold(p.name)) === i) train.push({ text: s, place: i, kind: KIND.name }) })

const long = winners.filter(({ s }) => s.length >= 5)
const typos = (seed: string, copies: number, from = long) => {
  const next = random(seed)
  const rows: Row[] = []
  for (let c = 0; c < copies; c++)
    for (const { s, i } of from) {
      const text = typo(s, next)
      if (!owner.has(fold(text))) rows.push({ text: normaliseQuery(text), place: i, kind: KIND.typo })
    }
  return rows
}
const large = [...long].sort((a, b) => places[b.i].population - places[a.i].population).slice(0, 20_000)
{
  const next = random("alias typos")
  for (const [place, texts] of others)
    for (const text of texts) if (isLatin(text) && text.length >= 5 && next() < 0.4) {
      const slipped = typo(fold(text), next)
      if (!owner.has(fold(slipped))) train.push({ text: normaliseQuery(slipped), place, kind: KIND.typo })
    }
}
for (const row of typos("train typos", 5)) train.push(row)
for (const row of typos("more train typos", 25, large)) train.push(row)
for (const row of typos("validation typos", 1)) validation.push(row)

// "Springfield, Illinois": the largest place of that name in the region.
const inRegion = new Map<string, number>()
places.forEach((p, i) => { const k = `${p.code}:${fold(p.ascii)}`; const held = inRegion.get(k); if (held === undefined || places[held].population < p.population) inRegion.set(k, i) })
const english = new Intl.DisplayNames("en", { type: "region" })
const languages = ["fr", "de", "es", "it", "pt", "nl", "ru", "tr", "ja", "zh", "ar", "pl"].map((l) => new Intl.DisplayNames(l, { type: "region" }))
{
  const next = random("hinted")
  const rows = [...inRegion.values()].flatMap((i) => {
    const p = places[i]
    if (!p.regionName) return []
    const name = next() < 0.6 ? p.ascii : p.name
    const region = p.country === "US" && next() < 0.5 ? p.region : p.regionName
    const country = next() < 0.75 ? english.of(p.country)! : languages[Math.floor(next() * languages.length)].of(p.country)!
    const r = next()
    const largest = owner.get(`${p.country}:${fold(name)}`) === i
    const text = r < 0.4 ? `${name}, ${region}` : r < 0.8 || !largest ? `${name}, ${region}, ${country}` : `${name}, ${country}`
    return [{ text: normaliseQuery(next() < 0.2 ? text.replaceAll(",", "") : text), place: i, kind: KIND.hinted }]
  })
  // Names in other languages, with the country in the same language.
  for (const [place, texts] of others)
    for (const text of texts) if (next() < 0.35) rows.push({ text: normaliseQuery(hintedAlias(text, places[place].country, next)), place, kind: KIND.hinted })
  rows.forEach((row, j) => (j % 40 === 0 ? validation : train).push(row))
}
const messy = (file: string) => readFileSync(new URL(`../../../data/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)).map((m) => ({ text: normaliseQuery(m.query), place: placeById.get(m.id)!, kind: KIND.messy }))
for (const row of messy("train/messy.jsonl")) train.push(row)
for (const row of messy("bench/messy.jsonl")) validation.push(row)

const ascii = places.map((p) => fold(p.ascii))
const foreign = aliases.filter((a) => !isLatin(a.text)).map((a) => normaliseQuery(a.text))
const invent = (split: string, count: number) => fakes(ascii, 3, count, random(`${split} fakes 3`))
const fake = (kind: number) => (text: string) => ({ text: normaliseQuery(text), place: -1, kind })
const trainFakes = invent("train", 500_000)
for (const row of trainFakes.map(fake(KIND.fake))) train.push(row)
for (const row of fakes(foreign, 3, 100_000, random("train foreign")).map(fake(KIND.fakeOther))) train.push(row)
for (const row of invent("validation", 10_000).map(fake(KIND.fake))) validation.push(row)
for (const row of fakes(foreign, 3, 5_000, random("validation foreign")).map(fake(KIND.fakeOther))) validation.push(row)

const find = (text: string, country?: string) => owner.get(country ? `${country}:${fold(text)}` : fold(text))
for (const { text, place } of longSearches(places, others, trainFakes, find, 700_000, random("long"))) train.push({ text: normaliseQuery(text), place, kind: KIND.long })
for (const { text, place } of longSearches(places, others, trainFakes, find, 4_000, random("validation long"))) validation.push({ text: normaliseQuery(text), place, kind: KIND.long })

// Tokens: 0 pads, 1 is any character too rare to learn, 2 is the space, 3 the comma, then letters by frequency.
const counts = new Map<string, number>()
for (const { text, kind } of train) if (kind === KIND.latin || kind === KIND.other) for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1)
const letters = [..."abcdefghijklmnopqrstuvwxyz0123456789"]
// Weights are tied to the vocabulary's order, so delete vocabulary.json only to train from scratch.
const kept = new URL("vocabulary.json", work)
const vocabulary: string[] = existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : [" ", ",", ...letters, ...[...counts].filter(([c, n]) => n >= 4 && c !== " " && c !== "," && !letters.includes(c)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c)]
const token = new Map(vocabulary.map((c, i) => [c, i + 2]))

function write(name: string, texts: string[], columns: Record<string, Int32Array | Float32Array>) {
  const tokens = new Uint16Array(texts.length * MAX)
  texts.forEach((text, r) => [...text].slice(0, MAX).forEach((c, j) => (tokens[r * MAX + j] = token.get(c) ?? 1)))
  writeFileSync(new URL(`${name}.tokens.bin`, work), tokens)
  for (const [k, v] of Object.entries(columns)) writeFileSync(new URL(`${name}.${k}.bin`, work), v)
  writeFileSync(new URL(`${name}.txt`, work), texts.join("\n"))
}
const rows = (r: Row[]) => ({ place: Int32Array.from(r, (x) => x.place), kind: Int32Array.from(r, (x) => x.kind) })
const countries = [...new Set(places.map((p) => p.country))]
const codes = [...new Set(places.map((p) => p.code))]
const regionOf = new Map(codes.map((c, i) => [c, i]))
const first = new Map(places.map((p) => [p.code, p] as const))
write("train", train.map((r) => r.text), rows(train))
write("validation", validation.map((r) => r.text), rows(validation))
write("places", places.map((p) => normaliseName(p.name)), {
  country: Int32Array.from(places, (p) => countries.indexOf(p.country)),
  region: Int32Array.from(places, (p) => regionOf.get(p.code)!),
  population: Float32Array.from(places, (p) => p.population),
  lat: Float32Array.from(places, (p) => p.lat),
  lng: Float32Array.from(places, (p) => p.lng),
})
write("regions", codes.map((c) => normaliseName(regionText(first.get(c)!))), {})
writeFileSync(new URL("vocabulary.json", work), JSON.stringify(vocabulary))
const tally = (r: Row[]) => Object.entries(KIND).map(([k, v]) => `${k} ${r.filter((x) => x.kind === v).length}`).join(", ")
console.log(`vocabulary ${vocabulary.length}, countries ${countries.length}, regions ${codes.length}\ntrain ${tally(train)}\nvalidation ${tally(validation)}`)
