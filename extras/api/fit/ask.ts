// node extras/api/fit/ask.ts <forward package> <out.jsonl> [processes]
//
// Asks a forward package, the areas and the postcodes about every tuning search, and writes down what each said and whether it was right.
// fit.py learns from that when an area should replace the town.
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { type AreaAnswer, openAreas } from "../../areas/src/index.ts"
import { open as openCodes, openTowns, settle } from "../../postcodes/src/index.ts"
import { isRight, type Search, searches } from "./searches.ts"

export type Town = { name: string; region: string; country: string; lat: number; lng: number; confidence: number }
export type Asked = Omit<Search, "fair" | "point"> & { town: Town | null; area: AreaAnswer | null; code: boolean; townRight: boolean; areaRight: boolean; codeRight: boolean }

const [folder, out, processes = "16", shard] = process.argv.slice(2)
if (!shard) {
  const parts = await Promise.all(Array.from({ length: +processes }, async (_, i) => {
    const child = spawn(process.execPath, [import.meta.filename, folder, `/tmp/asked-${i}`, processes, String(i)], { stdio: "inherit" })
    const [code] = await once(child, "close")
    if (code) throw new Error(`process ${i} failed`)
    return readFileSync(`/tmp/asked-${i}`, "utf8")
  }))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, parts.join(""))
  console.log(`${out}: ${parts.join("").split("\n").length - 1} searches`)
  process.exit()
}

const read = (path: string) => new Uint8Array(readFileSync(path)).buffer
const dist = resolve(folder, "dist")
const towns = await (await import(pathToFileURL(`${dist}/index.js`).href)).open()
const areas = openAreas(read("extras/areas/dist/areas.bin"))
const codes = openCodes(new Uint8Array(read("extras/postcodes/dist/5mb.bin")), { towns: openTowns(read(`${dist}/places.bin`)) })
const names = (await import(resolve("extras/text/dist/index.js"))).create(towns, Object.fromEntries(["places.bin", "aliases.txt", "chinese.txt", "memory.bin"].map((n) => [n, read(`${dist}/${n}`)])))

writeFileSync(out, searches().filter((_, i) => i % +processes === +shard).map((s) => {
  const town: Town | null = s.clue ? names.forward(s.text, s.clue) : towns.forward(s.text)
  const area = areas.find(s.text, s.clue)
  const [code] = settle(codes.find(s.text, s.clue), town)
  const { point, fair, ...rest } = s
  return `${JSON.stringify({
    ...rest, town, area, code: !!code, townRight: isRight(s, town, "town"), areaRight: isRight(s, area, area?.kind ?? ""), codeRight: isRight(s, code, "town"),
  } satisfies Asked)}\n`
}).join(""))
