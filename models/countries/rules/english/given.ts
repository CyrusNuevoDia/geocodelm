// For evals/countries/judge/score.ts: PACKS=datasets/packs/english/trial node evals/countries/judge/score.ts models/countries/rules/english/given.ts --given --country=US
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "../../engine/index.ts"

const packs = new Map<string, Pack>()
/** The country's pack from the folder in PACKS, or models/countries/dist. */
export function packIn(country: string, folder = process.env.PACKS ?? "models/countries/dist") {
  const known = packs.get(country)
  if (known) return known
  const file = readFileSync(`${folder}/${country}.bin`)
  const pack = openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength))
  packs.set(country, pack)
  return pack
}
export const geocode = (text: string, { country }: { country: string }) => packIn(country).find(text, 1)[0] ?? null
