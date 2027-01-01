// Select a single offline file from the catalog. This only reads coordinates
// and the directory. Open the chosen file separately for a house lookup.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { zstdDecompressSync } from "node:zlib"
import { root } from "./data.mjs"
import { openCity } from "./lookup.mjs"
import { openTowns } from "./towns.mjs"
import { distanceKM } from "./world.mjs"

export function openDirectory(bytes) {
  const data = zstdDecompressSync(bytes)
  assert.equal(data.length % 16, 0)
  const latAt = (i) => data.readInt32LE(i * 16) / 1e5
  const count = data.length / 16
  return function select(lon, lat, country) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)
      throw Error("Use longitude and latitude in degrees")
    // Every usable radius is at most 5 km. A 0.046° band covers that
    // distance at any latitude, including points across the date line.
    let lo = 0,
      hi = count
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (latAt(mid) < lat - 0.046) lo = mid + 1
      else hi = mid
    }
    let best = null
    for (let i = lo; i < count && latAt(i) <= lat + 0.046; i++) {
      const at = i * 16
      const x = data.readInt32LE(at + 4) / 1e5,
        y = latAt(i)
      const metres = distanceKM(lon, lat, x, y) * 1000
      const radius = data.readUInt16LE(at + 12)
      if (metres > radius) continue
      const id = data.readUInt32LE(at + 8)
      if (best && (metres > best.metres || (metres === best.metres && id >= best.id))) continue
      const cc = data.toString("ascii", at + 14, at + 16)
      if (country && cc !== country) continue
      best = { cc, id, lon: x, lat: y, radius, metres, file: cc + "/" + id + ".gca" }
    }
    return best
  }
}

export function openSelector(folder = root) {
  const select = openDirectory(readFileSync(join(folder, "downloads/centers.zst")))
  let towns
  function byName(place) {
    towns ??= openTowns(join(folder, "towns"))
    // Prefixes and typos can outrank small towns in a truncated list.
    const city = towns.search(place, Infinity).find((p) => p.match === "exact")
    return city ? select(city.lon, city.lat, city.cc) : null
  }
  return { select, byName }
}

// Group by the preselected file to avoid reopening it for every request.
// No request can change its route because of what the file contains.
function batch(router) {
  const queries = readFileSync(0, "utf8").trimEnd().split("\n").map(JSON.parse)
  const bins = new Map(),
    names = new Map()
  const rows = queries.map(({ id, lon, lat, city }, i) => {
    if (city !== undefined && !names.has(city)) names.set(city, router.byName(city))
    const file = (city === undefined ? router.select(lon, lat) : names.get(city))?.file ?? null
    if (file) {
      if (!bins.has(file)) bins.set(file, [])
      bins.get(file).push(i)
    }
    return { id, file, hits: [] }
  })
  for (const [file, indices] of bins) {
    const area = openCity(readFileSync(join(root, "downloads", file)))
    for (const i of indices) {
      const { city, lon, lat, number, street } = queries[i]
      if (city !== undefined) rows[i].hits = area.search(street, number)
      else {
        const match = area.reverse(lon, lat)
        if (match) rows[i].hits = [match.address]
      }
    }
  }
  for (const row of rows) console.log(JSON.stringify(row))
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { at: { type: "string" }, place: { type: "string" }, batch: { type: "boolean" } },
  })
  if (Object.keys(values).length !== 1) throw Error("Use --at=longitude,latitude or --place 'Town, CC'")
  const router = openSelector()
  if (values.batch) batch(router)
  else if (values.place) console.log(JSON.stringify(router.byName(values.place)))
  else {
    const point = values.at?.split(",")
    if (point?.length !== 2 || point.some((v) => !v.trim())) throw Error("Use --at=longitude,latitude")
    console.log(JSON.stringify(router.select(Number(point[0]), Number(point[1]))))
  }
}
