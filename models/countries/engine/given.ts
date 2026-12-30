// A module for evals/countries/judge/score.ts and evals/countries/test/score.ts, which pass the country: PACKS=<folder> node evals/countries/judge/score.ts models/countries/engine/given.ts --given
import { existsSync, readFileSync } from "node:fs"
import { openPack, type Pack } from "./index.ts"

const folder = process.env.PACKS ?? "models/countries/dist"
const packs = new Map<string, Pack | null>()
export function geocode(text: string, { country }: { country: string }) {
  if (!packs.has(country)) {
    const path = `${folder}/${country}.bin`
    const file = existsSync(path) && readFileSync(path)
    if (!file) console.error(`no pack for ${country}`)
    packs.set(country, file ? openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer) : null)
  }
  return packs.get(country)?.find(text, 1)[0] ?? null
}
