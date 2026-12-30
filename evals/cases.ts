// Real searches written for other geocoders, so nothing here was derived from GeoNames wording.
// Needs datasets/outside (see README). Places named without coordinates are looked up in the raw GeoNames data.
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { loadPlaces, loadRegions, type Place } from "./places.ts"

const FORWARD_KM = 25
const data = resolve(import.meta.dirname, "../datasets")
const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

export const countryCodes = new Map(
  readFileSync(`${data}/geonames/countryInfo.txt`, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => [line.split("\t")[1], line.split("\t")[0]] as const),
)
const regions = loadRegions()
const named = new Map<string, Place[]>()
for (const p of loadPlaces())
  for (const name of new Set([p.name, p.ascii, ...p.aliases].map(fold))) named.get(name)?.push(p) ?? named.set(name, [p])

export type Truth = { lat: number; lng: number; km: number }
export type Case = { kind: string; query: string; truth: Truth }

/** The most populous place with this name, inside the country and region if they're given. */
export function truthFor(name: string, country?: string, region?: string): Truth | undefined {
  const p = named.get(fold(name))?.find(
    (p) =>
      (!country || p.country === country) &&
      (!region || [p.region, regions.get(`${p.country}.${p.region}`) ?? ""].some((r) => fold(r) === fold(region))),
  )
  return p && { lat: p.lat, lng: p.lng, km: FORWARD_KM }
}

export const cases: Case[] = []
export let skipped = 0
const add = (kind: string, query: string, truth: Truth | undefined) =>
  truth && query.trim() ? cases.push({ kind, query: query.trim(), truth }) : skipped++

export const fieldsOf = (line: string, separator: string) =>
  [...line.matchAll(new RegExp(`(?:"((?:[^"]|"")*)"|([^${separator}]*))(?:${separator}|$)`, "g"))].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain)

for (const file of readdirSync(`${data}/outside/geocoder-tester`)) {
  const [head, ...lines] = readFileSync(`${data}/outside/geocoder-tester/${file}`, "utf8").trim().split("\n")
  const separator = head.includes(";") ? ";" : ","
  const columns = head.split(separator)
  for (const line of lines) {
    const row = Object.fromEntries(fieldsOf(line, separator).slice(0, columns.length).map((value, i) => [columns[i], value.trim()]))
    if (row.expected_coordinate) {
      const [lat, lng, metres] = row.expected_coordinate.split(",").map(Number)
      const kind = file.startsWith("poland_de") ? "city, German name" : "city"
      add(kind, row.query, { lat, lng, km: Math.max(FORWARD_KM, metres / 1000) })
    } else if (row.lat) add("reverse to city", `${row.lat},${row.lon}`, truthFor(row.expected_city, "DE"))
    else add("street search to city", row.query, row.expected_city ? truthFor(row.expected_city, file.startsWith("italy") ? "IT" : "FR") : undefined)
  }
}
// Autocomplete cases are half-typed on purpose, which is a different job from geocoding finished text.
for (const file of readdirSync(`${data}/outside/pelias`).filter((f) => !f.startsWith("autocomplete")))
  for (const test of JSON.parse(readFileSync(`${data}/outside/pelias/${file}`, "utf8")).tests) {
    const want = test.expected?.properties?.[0] ?? {}
    const country = countryCodes.get(want.country_a)
    const locality = want.locality ?? (want.layer === "locality" || /city_country|wof_local|placeholder/.test(file) ? want.name : undefined)
    const truth = locality && test.status !== "fail" ? truthFor(locality, country, want.region ?? want.region_a) : undefined
    if (test.in["point.lat"] !== undefined) add("reverse to city", `${test.in["point.lat"]},${test.in["point.lon"]}`, truth)
    else add("typed by hand", test.in.text ?? "", truth)
  }

/** Held searches are only ever scored, never listed or tuned on. */
export const isHeld = (query: string) => createHash("sha256").update(fold(query)).digest()[0] % 2 === 1

/** The larger set, written by more.ts. Kept apart, so the first 953 stay as they were. */
export const moreCases = (): Case[] =>
  readFileSync(`${data}/outside/more.jsonl`, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
