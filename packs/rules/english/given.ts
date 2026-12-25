// For packs/judge/score.ts: PACKS=data/packs/english/trial node packs/judge/score.ts packs/rules/english/given.ts --given --country=US
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "../../engine/index.ts"

const packs = new Map<string, Pack>()
/** The country's pack from the folder in PACKS, or packs/dist. */
export function packIn(country: string, folder = process.env.PACKS ?? "packs/dist") {
  const known = packs.get(country)
  if (known) return known
  const file = readFileSync(`${folder}/${country}.bin`)
  const pack = openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
  packs.set(country, pack)
  return pack
}
export const geocode = (text: string, { country }: { country: string }) => packIn(country).find(text, 1)[0] ?? null
