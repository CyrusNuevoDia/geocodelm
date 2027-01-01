// CLI and Node API for the offline experiments. Coordinates are longitude first.
import { readFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { decode } from "./codec.mjs"
import { prepare } from "./match.mjs"
import { prepare as reverse } from "./reverse.mjs"
import { numberKey } from "./names.mjs"
import { open, spatial } from "./search.mjs"
import { root } from "./data.mjs"
import { distanceKM } from "./world.mjs"

export function openCity(bytes) {
  const data = decode(bytes)
  const index = open(data)
  let south = 90,
    north = -90
  for (const lat of data.lat) {
    south = Math.min(lat, south)
    north = Math.max(lat, north)
  }
  const lookup = prepare(index)
  const locate = reverse(index, spatial(data))
  return {
    city: data.city,
    search(street, number, postcode = "") {
      const first = lookup(street, number)
      const key = numberKey(data.city.cc, number)
      return index.choices(first, postcode).map((i) => {
        return { ...index.get(i), numberMatch: index.key(i) === key }
      })
    },
    reverse(lon, lat, sigma = 0) {
      if (
        !Number.isFinite(lon) ||
        !Number.isFinite(lat) ||
        Math.abs(lon) > 180 ||
        Math.abs(lat) >= 90 ||
        !Number.isFinite(sigma) ||
        sigma < 0
      )
        throw Error("Invalid coordinate or GPS error")
      // The maximum scan is 100 m. A far-off polar request would otherwise
      // search an enormous range of longitudes in a low-latitude city's grid.
      if (lat < south - 0.001 || lat > north + 0.001) return null
      const disk = data.city.disk
      if (disk && 1000 * distanceKM(lon, lat, disk.lon, disk.lat) > disk.reverseMetres) return null
      const result = locate(lon, lat, sigma)
      if (result.house < 0) return null
      return {
        address: index.get(result.house),
        street: index.get(result.street).street,
        strong: result.confidence >= 0.95,
      }
    },
  }
}

if (import.meta.main) {
  const {
    values: { file, world, towns, registers, at, sigma },
    positionals,
  } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string" },
      world: { type: "string", default: root + "/atlas" },
      towns: { type: "string", default: root + "/towns" },
      registers: { type: "string" },
      at: { type: "string" },
      sigma: { type: "string", default: "0" },
    },
  })
  const coords = at?.split(",").map(Number)
  if (coords && (coords.length !== 2 || !coords.every(Number.isFinite))) throw Error("Use --at=longitude,latitude")
  if (!coords && !(file ? [2, 3].includes(positionals.length) : positionals.length === 1))
    throw Error(file ? "Use street number [postcode] or --at=lon,lat" : "Use one quoted query or --at=lon,lat")
  if (!file && Number(sigma)) throw Error("--sigma needs a city file")
  const geocoder = file
    ? openCity(readFileSync(file))
    : (await import("./query.mjs")).openGeocoder(world, towns, registers)
  try {
    const result = coords
      ? file
        ? geocoder.reverse(...coords, Number(sigma))
        : geocoder.reverse(...coords)
      : geocoder.search(...positionals)
    console.log(JSON.stringify(result, null, 2))
  } finally {
    geocoder.close?.()
  }
}
