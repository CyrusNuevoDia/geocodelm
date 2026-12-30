import { readFileSync } from "node:fs"

const DIR = new URL("../datasets/geonames/", import.meta.url)

export type Place = {
  id: number
  name: string
  ascii: string
  aliases: string[]
  lat: number
  lng: number
  country: string
  region: string
  population: number
}

/** Every place, most populous first. Ties break on id so tiers are reproducible. */
export function loadPlaces(): Place[] {
  return readFileSync(new URL("cities500.txt", DIR), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const c = line.split("\t")
      return {
        id: +c[0],
        name: c[1],
        ascii: c[2],
        aliases: c[3] ? c[3].split(",") : [],
        lat: +c[4],
        lng: +c[5],
        country: c[8],
        region: c[10],
        population: +c[14],
      }
    })
    .sort((a, b) => b.population - a.population || a.id - b.id)
}

/** Region display names keyed by "US.CA". */
export function loadRegions(): Map<string, string> {
  return new Map(
    readFileSync(new URL("admin1CodesASCII.txt", DIR), "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => line.split("\t").slice(0, 2) as [string, string]),
  )
}

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(a))
}
