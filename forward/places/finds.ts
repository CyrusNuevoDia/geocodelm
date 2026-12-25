// node forward/places/finds.ts <file>
//
// How many of GeoNames' settlements a file from build.ts finds within 25 km, by their main name and by their names in the
// country's own script (local.ts), in all and for some countries. Names are asked as somebody types them, with only `fold`.
import { createReadStream, readFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"
import { createInterface } from "node:readline"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import { distanceKm } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { continents, localNames } from "./local.ts"
import { open } from "./reader.ts"

const GONE = new Set(["PPLQ", "PPLW", "PPLH", "PPLCH"]) // as in prepare.ts
const SHOWN = ["CN", "JP", "TW", "GR", "RU", "UA", "AU", "CA", "MX", "BR"]
type Task = { file: string; names: string[]; from: number; lats: Float32Array; lngs: Float32Array }

if (!isMainThread) {
  const { file, names, from, lats, lngs } = workerData as Task
  const { find } = open(new Uint8Array(readFileSync(file)))
  names.forEach((name, i) => {
    const hit = find(name)
    lats[from + i] = hit?.lat ?? NaN
    lngs[from + i] = hit?.lng ?? NaN
  })
} else await main(process.argv[2])

async function main(file: string) {
  type Settlement = { country: string; lat: number; lng: number; main: number; locals: number[] }
  const numbered = new Map<string, number>()
  const number = (name: string) => numbered.get(name) ?? (numbered.set(name, numbered.size), numbered.size - 1)
  const settlements: Settlement[] = []
  for await (const line of createInterface({ input: createReadStream(resolve(import.meta.dirname, "../../data/geonames-all/populated.tsv")) })) {
    const c = line.split("\t")
    const main = fold(c[1])
    if (!main || GONE.has(c[7])) continue
    const locals = [...new Set(localNames(c[8], c[3]).map((name) => fold(name)))].filter(Boolean)
    settlements.push({ country: c[8], lat: +c[4], lng: +c[5], main: number(main), locals: locals.map(number) })
  }
  const names = [...numbered.keys()]
  const [lats, lngs] = [0, 0].map(() => new Float32Array(new SharedArrayBuffer(4 * names.length)))
  const threads = availableParallelism()
  const per = Math.ceil(names.length / threads)
  await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const task: Task = { file, names: names.slice(t * per, (t + 1) * per), from: t * per, lats, lngs }
      return new Promise<void>((done, fail) => new Worker(import.meta.filename, { workerData: task }).once("error", fail).once("exit", () => done()))
    }),
  )

  const groups = new Map(["all", ...SHOWN, "EU"].map((g) => [g, { settlements: 0, main: 0, local: 0, either: 0, withLocal: 0, mainWrong: 0, localWrong: 0 }]))
  for (const s of settlements) {
    const right = (name: number) => distanceKm(s.lat, s.lng, lats[name], lngs[name]) <= 25
    const wrong = (name: number) => !Number.isNaN(lats[name]) && !right(name)
    const [main, local] = [right(s.main), s.locals.some(right)]
    for (const group of ["all", s.country, continents.get(s.country) === "EU" ? "EU" : ""]) {
      const t = groups.get(group)
      if (!t) continue
      t.settlements++
      t.main += +main
      t.local += +local
      t.either += +(main || local)
      t.withLocal += +(s.locals.length > 0)
      t.mainWrong += +wrong(s.main)
      t.localWrong += +(!local && s.locals.some(wrong))
    }
  }
  console.log(`${file}\n${["", "settlements", "by main", "with local", "by local", "by either", "main wrong", "local wrong"].join("\t")}`)
  for (const [group, t] of groups) console.log([group, t.settlements, t.main, t.withLocal, t.local, t.either, t.mainWrong, t.localWrong].join("\t"))
}
