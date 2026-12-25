// Reads GeoNames' postcode file into sorted keys with points, one table per country.
import { readFileSync } from "node:fs"
import { STORED_PREFIX, keyNumber } from "../src/keys.ts"

const data = new URL("../../../data/", import.meta.url)
export type Point = [lat: number, lng: number]
/** One code, or all codes that share a prefix when a country is cut to fewer digits. */
export type Entry = { key: string; number: number; points: Point[]; middle: Point; codes: number; names: Set<string> }

export type Country = { code: string; population: number }
export const countries: Country[] = readFileSync(new URL("geonames/countryInfo.txt", data), "utf8").split("\n")
  .filter((line) => line && !line.startsWith("#")).map((line) => line.split("\t")).map((c) => ({ code: c[0], population: +c[7] }))

const RADIANS = Math.PI / 180
export function kilometres([lat, lng]: Point, [y, x]: Point) {
  const h = Math.sin(((y - lat) * RADIANS) / 2) ** 2 + Math.cos(lat * RADIANS) * Math.cos(y * RADIANS) * Math.sin(((x - lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

/** `cut` gives how many characters of each country's codes to keep. Codes that share them become one entry. */
export function loadEntries(cut: Record<string, number> = {}): Map<string, Entry[]> {
  const all = new Map<string, Map<string, Entry & { full: Set<string> }>>()
  for (const line of readFileSync(new URL("geonames-postcodes/allCountries.txt", data), "utf8").trimEnd().split("\n")) {
    const c = line.split("\t")
    const country = c[0]
    if (country === "WS") continue // Its only row is American Samoa's code.
    const full = c[1].replace(/ CEDEX.*/, "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(new RegExp(`^${STORED_PREFIX[country] ?? ""}`), "").slice(0, country === "CA" ? 3 : undefined)
    const key = full.slice(0, cut[country])
    const table = all.get(country) ?? all.set(country, new Map()).get(country)!
    const entry = table.get(key) ?? table.set(key, { key, number: keyNumber(key), points: [], middle: [0, 0], codes: 0, names: new Set(), full: new Set() }).get(key)!
    entry.points.push([+c[9], +c[10]])
    entry.full.add(full)
    if (entry.names.size < 60) entry.names.add(c[2])
  }
  return new Map([...all].map(([country, table]) => [country, [...table.values()].sort((a, b) => a.number - b.number).map(({ full, ...e }) => {
    const mean: Point = [0, 1].map((i) => e.points.reduce((sum, p) => sum + p[i], 0) / e.points.length) as Point
    // The row nearest the mean, because the mean of scattered villages can be far from all of them.
    const middle = e.points.reduce((best, p) => (kilometres(p, mean) < kilometres(best, mean) ? p : best))
    return { ...e, middle, codes: full.size }
  })]))
}
