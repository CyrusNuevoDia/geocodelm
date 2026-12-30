// The packs of a folder as one package with the country given, for evals/countries/judge/score.ts. PACKS=datasets/packs/latin/first node evals/countries/judge/score.ts models/countries/rules/latin/lab/packs.ts --given
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "../../../engine/index.ts"
const open = new Map<string, Pack>()
export async function geocode(text: string, { country }: { country: string }) {
  if (!open.has(country)) {
    const { buffer, byteOffset, byteLength } = readFileSync(`${process.env.PACKS ?? "models/countries/dist"}/${country}.bin`)
    open.set(country, openPack(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer))
  }
  return open.get(country)!.find(text, 1)[0] ?? null
}
