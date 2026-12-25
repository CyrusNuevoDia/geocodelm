// node train/prep.ts   ->   work/*.bin for train/*.py
//
// Text is normalised and tokenised here, so Python never has to agree with JS about Unicode.
import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { loadTrain, random } from "../places.ts"
import { fold, normalise, spellings } from "../src/text.ts"

const work = new URL("../work/", import.meta.url)
mkdirSync(work, { recursive: true })
const { places, aliases } = loadTrain()

// The most populous place with a string owns it, as in the benchmark.
const owner = new Map<string, number>()
const claim = (s: string, i: number) => {
  const held = owner.get(s)
  if (s && (held === undefined || places[held].population < places[i].population)) owner.set(s, i)
}
places.forEach((p, i) => { for (const s of new Set([fold(p.name), fold(p.ascii), ...spellings(p.name)])) claim(s, i) })
const named = new Set(owner.keys())
for (const a of aliases) claim(fold(a.text), a.place)

const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const isCode = (s: string) => /^[A-Z]{2,4}$/.test(s)
const heldOut = (folded: string) => createHash("sha256").update(`validation:${folded}`).digest()[0] < 13

const KEYS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
function typo(text: string, next: () => number) {
  const chars = [...text]
  for (let edits = chars.length > 8 && next() < 0.4 ? 2 : 1; edits > 0; edits--) {
    const i = 1 + Math.floor(next() * (chars.length - 1))
    const row = KEYS.find((r) => r.includes(chars[i]))
    const kind = next()
    if (kind < 0.3) chars.splice(i, 1)
    else if (kind < 0.5) chars.splice(i, 0, chars[i])
    else if (kind < 0.75 && i + 1 < chars.length) [chars[i], chars[i + 1]] = [chars[i + 1], chars[i]]
    else if (row) chars[i] = row[Math.max(0, row.indexOf(chars[i]) + (next() < 0.5 ? -1 : 1))] ?? row.at(-2)!
    else chars.splice(i, 1)
  }
  return chars.join("")
}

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
const KIND = { name: 0, latin: 1, other: 2, typo: 3, fake: 4, fakeOther: 5, code: 6 }
const train: Row[] = []
const validation: Row[] = []
for (const a of aliases) {
  const folded = fold(a.text)
  if (folded.length < 2 || owner.get(folded) !== a.place || named.has(folded)) continue
  const row = { text: normalise(a.text), place: a.place, kind: isCode(a.text) ? KIND.code : isLatin(a.text) ? KIND.latin : KIND.other }
  // Airport-style codes can only be memorised, so they never validate anything.
  if (row.text) (heldOut(folded) && row.kind !== KIND.code ? validation : train).push(row)
}
const winners = places.map((p, i) => ({ s: fold(p.ascii), i })).filter(({ s, i }) => owner.get(s) === i)
for (const { s, i } of winners) train.push({ text: s, place: i, kind: KIND.name })

const long = winners.filter(({ s }) => s.length >= 5)
const typos = (seed: string, copies: number, from = long) => {
  const next = random(seed)
  const rows: Row[] = []
  for (let c = 0; c < copies; c++)
    for (const { s, i } of from) {
      const text = typo(s, next)
      if (!owner.has(fold(text))) rows.push({ text: normalise(text), place: i, kind: KIND.typo })
    }
  return rows
}
const large = [...long].sort((a, b) => places[b.i].population - places[a.i].population).slice(0, 20_000)
for (const row of typos("train typos", 5)) train.push(row)
for (const row of typos("more train typos", 40, large)) train.push(row)
for (const row of typos("validation typos", 1)) validation.push(row)

const ascii = places.map((p) => fold(p.ascii))
const foreign = aliases.filter((a) => !isLatin(a.text)).map((a) => normalise(a.text))
const invent = (split: string, count: number, orders: number[]) => orders.flatMap((order) => fakes(ascii, order, count, random(`${split} fakes ${order}`)))
const fake = (kind: number) => (text: string) => ({ text: normalise(text), place: -1, kind })
for (const row of invent("train", 400_000, [3]).map(fake(KIND.fake))) train.push(row)
for (const row of fakes(foreign, 3, 100_000, random("train foreign")).map(fake(KIND.fakeOther))) train.push(row)
for (const row of invent("validation", 10_000, [3]).map(fake(KIND.fake))) validation.push(row)
for (const row of fakes(foreign, 3, 5_000, random("validation foreign")).map(fake(KIND.fakeOther))) validation.push(row)

// Tokens: 0 pads, 1 is any character too rare to learn, 2 is the space, then letters by frequency.
const counts = new Map<string, number>()
for (const { text, kind } of train) if (kind === KIND.latin || kind === KIND.other) for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1)
const letters = [..."abcdefghijklmnopqrstuvwxyz0123456789"]
const vocabulary = [" ", ...letters, ...[...counts].filter(([c, n]) => n >= 4 && c !== " " && !letters.includes(c)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c]) => c)]
const token = new Map(vocabulary.map((c, i) => [c, i + 2]))
const MAX = 40

function write(name: string, texts: string[], columns: Record<string, Int32Array | Float32Array>) {
  const tokens = new Uint16Array(texts.length * MAX)
  texts.forEach((text, r) => [...text].slice(0, MAX).forEach((c, j) => (tokens[r * MAX + j] = token.get(c) ?? 1)))
  writeFileSync(new URL(`${name}.tokens.bin`, work), tokens)
  for (const [k, v] of Object.entries(columns)) writeFileSync(new URL(`${name}.${k}.bin`, work), v)
  writeFileSync(new URL(`${name}.txt`, work), texts.join("\n"))
}
const rows = (r: Row[]) => ({ place: Int32Array.from(r, (x) => x.place), kind: Int32Array.from(r, (x) => x.kind) })
const countries = [...new Set(places.map((p) => p.country))]
write("train", train.map((r) => r.text), rows(train))
write("validation", validation.map((r) => r.text), rows(validation))
write("places", places.map((p) => normalise(p.name)), {
  country: Int32Array.from(places, (p) => countries.indexOf(p.country)),
  population: Float32Array.from(places, (p) => p.population),
  lat: Float32Array.from(places, (p) => p.lat),
  lng: Float32Array.from(places, (p) => p.lng),
})
writeFileSync(new URL("vocabulary.json", work), JSON.stringify(vocabulary))
const tally = (r: Row[]) => Object.entries(KIND).map(([k, v]) => `${k} ${r.filter((x) => x.kind === v).length}`).join(", ")
console.log(`vocabulary ${vocabulary.length}\ntrain ${tally(train)}\nvalidation ${tally(validation)}`)
