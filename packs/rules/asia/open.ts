import { readStore } from "./format.ts"
import { KINDS, split } from "./kinds.ts"
import { openStore, type Found, type Reading, type Store } from "./read.ts"

export type Pack = { country: string; find(text: string, limit?: number): Found[]; regionAt(lat: number, lng: number): string | null }

/** Chance that the best reading is right, fitted by try/fit.ts on tuning searches and on text that names no place here. */
const WEIGHTS = { base: -1.37, covered: 4.08, chain: 1.25, typed: 0.32, before: 0.81, after: -1.72, close: -2.06, quality: 6.19, size: 0.69, post: 1.52, street: 0.45, short: -3.85, whole: 0.65, left: 1.23 }
export function features(r: Reading, weight: number) {
  return { base: 1, covered: r.covered, chain: Math.min(r.levels, 3) - 1, typed: r.typed / 2, before: r.before, after: r.after, close: r.rivals ? 1 : Math.max(0, 1 - r.margin / 3) * 0.5, quality: r.quality - 1, size: weight - 5, post: +r.post, street: +r.street, short: Math.max(0, 1 - r.letters / 6), whole: +(r.covered > 0.95), left: Math.min(1, r.left / 20) }
}
export const confidence = (r: Reading, weight: number, w: Record<string, number> = WEIGHTS) => 1 / (1 + Math.exp(-Object.entries(features(r, weight)).reduce((sum, [k, v]) => sum + v * (w[k] ?? 0), 0)))

export function openPack(bytes: ArrayBuffer): Pack {
  return openFrom(readStore(bytes))
}

export function openFrom(store: Store): Pack & { readings: (text: string) => Reading[]; store: Store } {
  const { country, level, parent, lat, lng, weight } = store
  const { readings, say, km } = openStore(store)
  const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
  function nameOf(id: number) {
    const [first] = store.local(id)
    const { stem, kind } = first ? split(first, country) : { stem: "", kind: -1 }
    const shown = kind >= 0 && level[id] < 5 ? KINDS[country][kind].shown : ""
    return (store.latin(id) || capital(say(stem.length > 1 ? stem : first ?? ""))) + (stem.length > 1 || store.latin(id) ? shown : "")
  }
  function regionOf(id: number) {
    while (level[id] > 1) id = parent[id]
    return level[id] === 1 ? nameOf(id) : null
  }
  return {
    country, readings, store,
    regionAt(y, x) {
      const narrow = Math.cos((y * Math.PI) / 180)
      let [best, least] = [0, Infinity]
      for (let id = 1; id < level.length; id++) {
        const far = level[id] < 3 ? Infinity : (lat[id] - y) ** 2 + ((lng[id] - x) * narrow) ** 2
        if (far < least) [best, least] = [id, far]
      }
      return regionOf(best)
    },
    find(text, limit = 5) {
      // Nobody writes an address longer than this, and the time grows with the length.
      const list = readings(text.slice(0, 200))
      if (!list.length) return []
      const kept: Reading[] = []
      for (const r of list) {
        if (kept.length >= limit) break
        // A town and the area named after it are one answer.
        if (!kept.some((k) => km(k.id, r.id) < 10)) kept.push(r)
      }
      // A number beside words that name no place here may be anything.
      const sure = Math.min(confidence(list[0], weight[list[0].id]), list[0].post && !list[0].covered ? 0.3 : 1)
      const share = kept.map((r) => Math.exp((r.score - list[0].score) * 1.2)), all = share.reduce((a, b) => a + b, 0)
      return kept.map((r, i) => {
        return {
          name: nameOf(r.id), region: regionOf(r.id), country, lat: +lat[r.id].toFixed(4), lng: +lng[r.id].toFixed(4),
          kind: r.post && r.covered < 0.2 ? "postcode" : level[r.id] < 5 ? "area" : "town",
          confidence: +(i ? Math.min(sure, 1 - sure) * share[i] / all : sure).toFixed(3), covered: +r.covered.toFixed(3), size: +weight[r.id].toFixed(2),
        }
      })
    },
  }
}
