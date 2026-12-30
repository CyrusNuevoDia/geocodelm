// For evals/countries/judge/score.ts: PACKS=datasets/packs/europe/dist node evals/countries/judge/score.ts models/countries/rules/europe/given.ts --given --country=DE
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "../../engine/index.ts"

const packs = new Map<string, Pack>()
export function geocode(text: string, { country }: { country: string }) {
  if (!packs.has(country)) {
    const file = readFileSync(`${process.env.PACKS ?? "models/countries/dist"}/${country}.bin`)
    packs.set(country, openPack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)))
  }
  return packs.get(country)!.find(text, 1)[0] ?? null
}
