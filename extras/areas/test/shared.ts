import { resolve } from "node:path"

export const DATA = resolve(import.meta.dirname, "../../../data")
export const OUT = `${DATA}/areas-test`

export type Area = { id: number; kind: "country" | "region"; country: string; territory?: true; names: string[]; box?: number[] }
/** An answer that counts as right. Areas are looked up in areas.json by id, towns and points match by distance. */
export type Fair = { area: number } | { kind: "town" | "point"; country?: string; name?: string; lat: number; lng: number; km: number }
export type Options = { country?: string; near?: { lat: number; lng: number } }
export type Row = {
  kind: string
  query: string
  options?: Options
  /** Rows about the same area share a group, and the 95% range counts each group once. */
  group: string
  fair: Fair[]
  /** For text that isn't a coordinate: "null" allows no answer at all, "no point" allows a town. */
  allow?: "null" | "no point"
  notation?: string
}

/** Unlike the fold in bench, this keeps the vowel signs of Indic scripts, which tell names apart. */
export const fold = (s: string) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()
