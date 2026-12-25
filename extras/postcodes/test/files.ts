import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

export const data = resolve(import.meta.dirname, "../../../data")
export const work = resolve(import.meta.dirname, "work")

export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
export const hash = (s: string) => createHash("sha256").update(s).digest().readUInt32BE(1)
/** The same rule as bench/cases.ts, so a search held there is held here. */
export const isHeld = (query: string) => createHash("sha256").update(fold(query)).digest()[0] % 2 === 1

/** A code without spaces, hyphens, case or full-width digits. */
export const squeeze = (s: string) => s.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "")

const fieldsOf = (line: string, separator: string) =>
  [...line.matchAll(new RegExp(`(?:"((?:[^"]|"")*)"|([^${separator}]*))(?:${separator}|$)`, "g"))].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain)

export type Row = Record<string, string>
export function csvRows(file: string): Row[] {
  const [head, ...lines] = readFileSync(file, "utf8").trim().split(/\r?\n/)
  const separator = head.includes(";") ? ";" : ","
  const columns = head.split(separator)
  return lines.filter(Boolean).map((line) => Object.fromEntries(fieldsOf(line, separator).slice(0, columns.length).map((v, i) => [columns[i], v.trim()])))
}

export type Country = { code: string; iso3: string; population: number }
export const countries: Country[] = readFileSync(`${data}/geonames/countryInfo.txt`, "utf8")
  .split("\n")
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => line.split("\t"))
  .map((c) => ({ code: c[0], iso3: c[1], population: +c[7] }))
export const population = new Map(countries.map((c) => [c.code, c.population]))

export type Point = [lat: number, lng: number]
export type Entry = { points: Point[]; names: string[]; cedex: boolean }

/** Prefixes that the file itself keeps inside the code, such as LV-1010 and AZ 1000. */
export const STORED_PREFIX: Record<string, string> = { AD: "AD", AI: "AI", AZ: "AZ", HT: "HT", LU: "L", LV: "LV", MD: "MD" }

/** country -> squeezed code -> its rows. Canada has two full codes in the file, which join their first three characters. */
export function loadCodes(): Map<string, Map<string, Entry>> {
  const all = new Map<string, Map<string, Entry>>()
  for (const line of readFileSync(`${data}/geonames-postcodes/allCountries.txt`, "utf8").trimEnd().split("\n")) {
    const c = line.split("\t")
    if (c[0] === "WS") continue // The only row is American Samoa's code.
    const key = squeeze(c[1].replace(/ CEDEX.*/, "")).replace(new RegExp(`^${STORED_PREFIX[c[0]] ?? ""}`), "").slice(0, c[0] === "CA" ? 3 : undefined)
    const codes = all.get(c[0]) ?? all.set(c[0], new Map()).get(c[0])!
    const entry = codes.get(key) ?? codes.set(key, { points: [], names: [], cedex: true }).get(key)!
    const point: Point = [+(+c[9]).toFixed(3), +(+c[10]).toFixed(3)]
    if (!entry.points.some((p) => p[0] === point[0] && p[1] === point[1])) entry.points.push(point)
    for (const name of [c[2], c[5], c[7]]) if (name && !entry.names.includes(name)) entry.names.push(name)
    entry.cedex &&= c[1].includes("CEDEX")
  }
  return all
}

/** One country that uses the code, and where. No points means only the country is known. */
export type Use = { country: string; points: Point[]; names: string[] }
export type Case = {
  kind: string
  text: string
  options?: { country?: string; near?: { lat: number; lng: number } }
  /** Empty when the text holds no postcode. */
  uses: Use[]
  /** "first" when only uses[0] is right, "any" when each of them is. */
  accept: "first" | "any"
  /** An answer's start and end have to take in the core and stay inside the outer. */
  core?: [number, number]
  outer?: [number, number]
  /** False when the GeoNames file has no row for this code near the truth, so no module built on it can be right. */
  inFile?: boolean
  /** Every answer has to have read the right part of the text, not just the first. */
  strict?: boolean
}
