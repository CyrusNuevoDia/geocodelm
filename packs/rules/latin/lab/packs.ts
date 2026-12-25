// The packs of a folder as one package with the country given, for packs/judge/score.ts. PACKS=data/packs/latin/first node packs/judge/score.ts packs/rules/latin/lab/packs.ts --given
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "../../../engine/index.ts"
const open = new Map<string, Pack>()
export async function geocode(text: string, { country }: { country: string }) {
  if (!open.has(country)) {
    const { buffer, byteOffset, byteLength } = readFileSync(`${process.env.PACKS ?? "packs/dist"}/${country}.bin`)
    open.set(country, openPack(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer))
  }
  return open.get(country)!.find(text, 1)[0] ?? null
}
