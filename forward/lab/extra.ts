// node extra.ts   ->   work/roman.*.bin   Romanised training aliases as training rows of a kind of their own.
//
// A spelling is left out if we already train on it or if another place owns it. One that validation happens to keep aside
// stays in: it was made from training aliases alone, just as the product's will be, and hits like that are the point. The
// first version dropped those 13,424 and so couldn't see most of the gain. `node extra.ts strict` still does.
import { readFileSync, writeFileSync } from "node:fs"
import { heldOut, loadTrain, spellings } from "../encoder/places.ts"
import { fold, normaliseQuery } from "../encoder/src/text.ts"

const MAX = 64
const KIND = 10
const strict = process.argv[2] === "strict"
const out = strict ? "extra" : "roman"
const work = new URL("work/", import.meta.url)
const prepared = work
const { places } = loadTrain()
const texts = readFileSync(new URL("train.txt", prepared), "utf8").split("\n")
const bytes = readFileSync(new URL("train.place.bin", prepared))
const placeOf = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
const kindBytes = readFileSync(new URL("train.kind.bin", prepared))
const kindOf = new Int32Array(kindBytes.buffer, kindBytes.byteOffset, kindBytes.length / 4)
const larger = (a: number, b: number) => places[a].population >= places[b].population

const known = new Map<string, number>()
places.forEach((p, i) => { for (const s of [fold(p.name), fold(p.ascii), ...spellings(p.name)]) if (!known.has(s) || larger(i, known.get(s)!)) known.set(s, i) })
texts.forEach((t, r) => { if (kindOf[r] <= 2) known.set(fold(t), placeOf[r]) })

const made = new Map<string, number>()
const tally = { made: 0, known: 0, elsewhere: 0, held: 0 }
for (const line of readFileSync(new URL("romanised.tsv", work), "utf8").trimEnd().split("\n")) {
  const [row, ...spelled] = line.split("\t")
  const place = placeOf[+row]
  for (const s of spelled) {
    const text = normaliseQuery(s)
    const folded = fold(text)
    if (folded.length < 2 || /[^\x00-\x7f]/.test(text)) continue
    tally.made++
    const owner = known.get(folded)
    if (owner !== undefined) owner === place ? tally.known++ : tally.elsewhere++
    else if (strict && heldOut(folded)) tally.held++
    else if (!made.has(text) || larger(place, made.get(text)!)) made.set(text, place)
  }
}
const vocabulary: string[] = JSON.parse(readFileSync(new URL("vocabulary.json", work), "utf8"))
const token = new Map(vocabulary.map((c, i) => [c, i + 2]))
const rows = [...made]
const tokens = new Uint16Array(rows.length * MAX)
rows.forEach(([text], r) => [...text].slice(0, MAX).forEach((c, j) => (tokens[r * MAX + j] = token.get(c) ?? 1)))
writeFileSync(new URL(`${out}.tokens.bin`, work), tokens)
writeFileSync(new URL(`${out}.place.bin`, work), Int32Array.from(rows, ([, p]) => p))
writeFileSync(new URL(`${out}.kind.bin`, work), new Int32Array(rows.length).fill(KIND))
writeFileSync(new URL(`${out}.txt`, work), rows.map(([t]) => t).join("\n"))
console.log(tally, rows.length, "rows")
for (let i = 0; i < 30; i++) { const [t, p] = rows[Math.floor((i / 30) * rows.length)]; console.log(t, "|", places[p].name) }
