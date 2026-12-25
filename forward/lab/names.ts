// node names.ts [least=2]   ->   data/weights/names.tsv: other names our places might go by, most often written first
//
// Columns: GeoNames id, times written by invent.py, 1 if romanise.py makes the same name from a training alias, and the text
// as normaliseQuery leaves it. Everything comes from data/train alone. None of the names is one we already have, or another place's.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { loadTrain } from "../encoder/places.ts"

const least = +(process.argv[2]?.split("=")[1] ?? 2)
const work = new URL("work/", import.meta.url), out = new URL("../../data/weights/", import.meta.url)
mkdirSync(out, { recursive: true })
const { places } = loadTrain()
const names = new Map<string, [id: number, times: number, roman: number]>()
const bytes = readFileSync(new URL("roman.place.bin", work))
const placeOf = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
readFileSync(new URL("roman.txt", work), "utf8").split("\n").forEach((text, i) => names.set(text, [places[placeOf[i]].id, 0, 1]))
for (const line of readFileSync(new URL("made1.tsv", work), "utf8").trimEnd().split("\n")) {
  const [place, times, , text] = line.split("\t"), id = places[+place].id, held = names.get(text)
  if (held?.[0] === id) held[1] = +times
  else if (!held && +times >= least) names.set(text, [id, +times, 0])
}
const rows = [...names].sort((a, b) => b[1][1] + 3 * b[1][2] - a[1][1] - 3 * a[1][2])
writeFileSync(new URL("names.tsv", out), rows.map(([text, columns]) => [...columns, text].join("\t")).join("\n") + "\n")
console.log(rows.length, "names,", rows.filter(([, r]) => r[2]).length, "of them romanised")
for (let i = 0; i < 12; i++) console.log(rows[Math.floor((i / 12) * rows.length)].flat().join(" | "))
