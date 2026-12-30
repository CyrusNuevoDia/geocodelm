// Opens our packs the way evals/countries/judge/score.ts asks for: node evals/countries/judge/score.ts models/countries/rules/asia/judge.ts --given --country=JP [--misses]
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "./open.ts"

const folder = process.env.PACKS ?? "datasets/packs/asia/dist", packs = new Map<string, Pack>()
export function geocode(text: string, { country }: { country?: string } = {}) {
  if (!country || !/^(CN|JP|TW|HK|MO|KR)$/.test(country)) return null
  if (!packs.has(country)) { const b = readFileSync(`${folder}/${country}.bin`); packs.set(country, openPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)) }
  return packs.get(country)!.find(text, 1)[0] ?? null
}
