// Opens our packs the way packs/judge/score.ts asks for: node packs/judge/score.ts packs/rules/asia/judge.ts --given --country=JP [--misses]
import { readFileSync } from "node:fs"
import { openPack, type Pack } from "./open.ts"

const folder = process.env.PACKS ?? "data/packs/asia/dist", packs = new Map<string, Pack>()
export function geocode(text: string, { country }: { country?: string } = {}) {
  if (!country || !/^(CN|JP|TW|HK|MO|KR)$/.test(country)) return null
  if (!packs.has(country)) { const b = readFileSync(`${folder}/${country}.bin`); packs.set(country, openPack(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)) }
  return packs.get(country)!.find(text, 1)[0] ?? null
}
