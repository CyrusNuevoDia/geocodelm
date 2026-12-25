// node forward/places/spellings.ts [names]
//
// Are the spellings that find() tries in reader.ts worth the extra look-ups? Asks for settlements the way people may type them, against the whole list of names or its first few.
import { createReadStream } from "node:fs"
import { createInterface } from "node:readline"
import { resolve } from "node:path"
import { distanceKm } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { forms } from "./reader.ts"

const data = resolve(import.meta.dirname, "../../data")
const lines = (file: string) => createInterface({ input: createReadStream(`${data}/${file}`) })
const listed = new Map<string, [number, number]>()
const most = +(process.argv[2] ?? Infinity)
for await (const line of lines("villages/release.tsv")) {
  if (listed.size >= most) break
  const [name, lat, lng] = line.split("\t")
  listed.set(name, [+lat, +lng])
}
const typed: Record<string, (name: string) => string | undefined> = {
  "umlauts written out": (name) => (/[äöüÄÖÜ]/.test(name) ? fold(name, true) : undefined),
  "Sankt or Saint as St.": (name) => (/^(sankt|saint) /.test(fold(name)) ? fold(name).replace(/^\w+/, "st") : undefined),
  "Sainte as Ste": (name) => (/^sainte /.test(fold(name)) ? fold(name).replace(/^\w+/, "ste") : undefined),
  "St. as Sankt": (name) => (/^st /.test(fold(name)) ? fold(name).replace(/^st/, "sankt") : undefined),
  "St. as Saint": (name) => (/^st /.test(fold(name)) ? fold(name).replace(/^st/, "saint") : undefined),
  "hyphens left out": (name) => (/\p{L}-\p{L}/u.test(name) ? fold(name.replaceAll("-", "")) : undefined),
  "as it is": (name) => fold(name),
}
const tallies = Object.fromEntries(Object.keys(typed).map((kind) => [kind, { names: 0, plain: 0, plainWrong: 0, form: 0, formWrong: 0, tries: 0 }]))
for await (const line of lines("geonames-all/populated.tsv")) {
  const c = line.split("\t")
  for (const [kind, type] of Object.entries(typed)) {
    const query = type(c[1])
    if (!query) continue
    const t = tallies[kind]
    t.names++
    const near = (at: [number, number]) => distanceKm(+c[4], +c[5], at[0], at[1]) <= 25
    const plain = listed.get(query)
    if (plain) near(plain) ? t.plain++ : t.plainWrong++
    if (plain) continue
    for (const form of forms(query)) {
      t.tries++
      const at = listed.get(form)
      if (!at) continue
      near(at) ? t.form++ : t.formWrong++
      break
    }
  }
}
console.log("columns: settlements, then of those: found as typed, wrong place as typed, found by a form, wrong place by a form, forms tried for each that wasn't found as typed")
for (const [kind, t] of Object.entries(tallies)) {
  const share = (n: number) => `${((100 * n) / t.names).toFixed(1)}%`
  console.log(kind.padEnd(24), String(t.names).padStart(8), [t.plain, t.plainWrong, t.form, t.formWrong].map((n) => share(n).padStart(7)).join(" "), (t.tries / (t.names - t.plain - t.plainWrong)).toFixed(2).padStart(6))
}
// What the forms cost: names that aren't in the list and still get extra look-ups.
let [extra, asked] = [0, 0]
for (const name of listed.keys()) asked++, (extra += forms(name).length)
console.log(`${(extra / asked).toFixed(3)} forms for a name, on average`)
