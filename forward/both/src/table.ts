import { openChance } from "../../encoder/src/chance.ts"
import { weights } from "../../table/src/weights.ts"
import { create } from "./made/geocoder.ts"

weights.explain = true
/** Places passed on for each search: the cheapest ones, unless they cost this many nats more than the best. */
const KEPT = 16
const BEHIND = 14

export type Found = { cost: number; match: number; rest: number }
export type Why = { exact: boolean; familiar: number; letters: number; margin: number }

/** The table wants its names and places in two files. Both are already in the encoder's places.bin, in another arrangement. */
function arrange(places: ArrayBuffer) {
  const [count, bits, names, regions, cells] = new Uint32Array(places, 0, 5)
  const bytes = new Uint8Array(places, 20)
  const rest = bytes.subarray(names)
  const file = new Uint8Array(20 + rest.length)
  file.set(new Uint8Array(Uint32Array.of(count, bits, 8, regions, cells).buffer))
  file.set(rest, 20)
  return { "names.txt": bytes.slice(0, names).buffer, "places.bin": file.buffer }
}

/** The package without a model, as a source of candidates: what each one costs, and why the best one won. */
export async function openTable(files: Record<string, ArrayBuffer | WebAssembly.Module>, runsOfLetters: Uint32Array) {
  const own: typeof files = { ...files, ...arrange(files["places.bin"] as ArrayBuffer) }
  const chance = openChance(runsOfLetters)
  // From the table's letter codes (1-26 for a-z, 27 for a space, then digits) to the encoder's tokens.
  const cost = (codes: ArrayLike<number>) => chance(Array.from(codes, (c) => (c < 27 ? c + 3 : c === 27 ? 2 : 30)), 0, codes.length)
  const table = await create(own, { add() {}, cost })
  // The table's closures hold on to this object, and with it to megabytes that only loading needed.
  for (const name in own) delete own[name]
  return (text: string) => {
    const found = new Map<number, Found>()
    const areas = new Map<number, boolean>()
    const hit = table.forward(text, (place, cost, match, rest) => {
      const held = found.get(place)
      if (!held || cost < held.cost) found.set(place, { cost, match, rest })
    }, areas)
    const sorted = [...found].sort(([, a], [, b]) => a.cost - b.cost)
    const kept = sorted.filter(([place, f], i) => areas.has(place) || (i < KEPT && f.cost < sorted[0][1].cost + BEHIND))
    return { found: new Map(kept), areas, why: (hit as { why?: Why } | null)?.why, confidence: hit?.confidence ?? 0 }
  }
}
