import { loadAliases, loadPlaces } from "../build/data.ts"
import { fold, spellings } from "../src/fold.ts"
import { symbols } from "../src/symbols.ts"
import { createHash } from "node:crypto"
export const isLatin = (s: string) => !/[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Lm}\p{S}]/u.test(s)
const isCode = (s: string) => /^[A-Z]{2,4}$/.test(s)
export const places = loadPlaces()
const at = new Map(places.map((p, i) => [p.id, i]))
export const claim = new Map<string, number>()
places.forEach((p, i) => { for (const s of [fold(p.name), fold(p.ascii)]) if (!claim.has(s)) claim.set(s, i) })
export const aliases = loadAliases().map(({ id, text }) => ({ i: at.get(id)!, text, f: fold(text), latin: isLatin(text), s: symbols(text) })).filter((a) => a.f)
for (const a of aliases) if ((claim.get(a.f) ?? Infinity) > a.i) claim.set(a.f, a.i)
export const held = (f: string) => createHash("sha256").update(`holdout:${f}`).digest()[0] < 13
export const train = aliases.filter((a) => !held(a.f))
export const plainForms = places.map((p) => [...new Set(spellings(p.name).map((s) => s.replace(/[^a-z ]/g, "").trim()).filter(Boolean))])

/** Held-out aliases with the chance each would be drawn in a 500-query weighted sample; expected score = sum(pi*right)/500. */
export function evalSet(latin: boolean, want = 500, from = aliases.filter((a) => held(a.f) && !isCode(a.text))) {
  const pool = from.filter((a) => a.latin === latin && a.f.length >= 3 && claim.get(a.f) === a.i)
  let lo = 0, hi = 1
  const total = (l: number) => pool.reduce((s, a) => s + 1 - Math.exp(-l * (places[a.i].population + 1)), 0)
  while (total(hi) < want) hi *= 2
  for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (total(mid) < want) lo = mid; else hi = mid }
  return pool.map((a) => ({ ...a, pi: (1 - Math.exp(-hi * (places[a.i].population + 1))) / want })).filter((a) => a.pi > 2e-5).sort((a, b) => b.pi - a.pi)
}
