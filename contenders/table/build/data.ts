import { readFileSync } from "node:fs"

export type Place = {
  id: number
  name: string
  ascii: string
  lat: number
  lng: number
  country: string
  region: string
  regionName: string
  population: number
}

const rows = (file: string) =>
  readFileSync(new URL(`../../../data/train/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

export const loadPlaces = (): Place[] => rows("places.jsonl").sort((a: Place, b: Place) => b.population - a.population || a.id - b.id)
export const loadAliases = (): { id: number; text: string }[] => rows("aliases.jsonl")
