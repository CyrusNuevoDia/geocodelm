// A module for packs/judge/score.ts and packs/test/score.ts, which pass the country: PACKS=<folder> node packs/judge/score.ts packs/engine/given.ts --given
import { existsSync, readFileSync } from "node:fs"
import { openPack, type Pack } from "./index.ts"

const folder = process.env.PACKS ?? "packs/dist"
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
