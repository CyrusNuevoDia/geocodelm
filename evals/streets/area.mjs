// Extract a self-contained download from any rectangle or disk. This path has no city
// roster, political boundary data or benchmark fixtures.
import { writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { join } from "node:path"
import { collect, compact, root } from "./data.mjs"
import { encode } from "./codec.mjs"
import { bounds as windowFor, distanceKM, openWorld } from "./world.mjs"
import { openTowns } from "./towns.mjs"

// A named download is a window around a gazetteer point. Never silently
// choose one Springfield, or treat the window as a municipal boundary.
export function placeArea(towns, query, km) {
  const hits = openTowns(towns)
    .search(query, 20)
    .filter((t) => t.match === "exact" && t.countryMatch)
  if (hits.length !== 1) throw Error("Use one unambiguous town, region and country, or specify --box")
  const { lon, lat, cc, name, region } = hits[0]
  return { cc, name, region, ...windowAround(lon, lat, km) }
}

export function windowAround(lon, lat, km) {
  if (!(km > 0 && Number.isFinite(km))) throw Error("Supply a positive --km extent")
  const { dx, dy } = windowFor(lon, lat, km * 1000)
  return { bounds: [lon - dx, lat - dy, lon + dx, lat + dy], lon, lat, km }
}

// Grow to the first over-budget disk, then bisect. Compression isn't strictly
// monotone. Return the largest measured fit, never a size extrapolation.
function fitDisk({ lon, lat, km, radius, fit }, build) {
  const margin = 101 + Math.ceil(radius)
  const max = Math.floor(km * 1000)
  let low = margin,
    high = max + 1,
    r = Math.min(max, 1500),
    best
  while (low + 1 < high) {
    const disk = { lon, lat, storedMetres: r, reverseMetres: r - margin }
    const trial = build(windowAround(lon, lat, r / 1000).bounds, disk)
    if (trial && trial.bytes.length > fit) high = r
    else {
      if (trial?.inside) best = trial
      low = r
    }
    r = high > max ? Math.min(max, r * 2) : Math.floor((low + high) / 2)
  }

  return best
}

export function extract(options, layers) {
  const { bounds, cc, name, radius, compact: small, fit } = options
  const [west, south, east, north] = bounds
  if (
    bounds.length !== 4 ||
    !bounds.every(Number.isFinite) ||
    west < -180 ||
    east > 180 ||
    south <= -90 ||
    north >= 90 ||
    !(west < east && south < north)
  )
    throw Error("Expected west,south,east,north within one longitude interval")
  if (!/^[A-Z]{2}$/.test(cc) || !name) throw Error("Supply a place name and two-letter country code")
  if (!Number.isFinite(radius) || (radius !== 0 && !(radius >= 0.1 && radius < 1000)))
    throw Error("Use a coordinate tolerance of 0 or 0.1–999 m")
  if (fit !== undefined && (!options.km || !Number.isSafeInteger(fit) || fit < 1 || radius > 2))
    throw Error("Use --fit BYTES with --place or --near and a coordinate tolerance of at most 2 m")
  const city = { cc, name, y: (south + north) / 2 }
  function build(box, disk) {
    const counts = { unlabelled: 0 }
    const table = collect(city, layers.keys(), (_, layer, emit) => {
      const key = layer === "reg" ? "register" : "osm"
      counts[key] = 0
      layers.get(layer).visitArea(box, (point) => {
        if (disk && 1000 * distanceKM(disk.lon, disk.lat, point.lon, point.lat) > disk.storedMetres) return
        if (!point.street || !point.number) {
          counts.unlabelled++
          return
        }
        counts[key]++
        emit(point.street, point.number, point.postcode, Math.round(point.lon * 1e6), Math.round(point.lat * 1e6))
      })
    })
    if (!table.lon.length) return
    if (small) compact(table)
    const result = { records: table.lon.length, counts, bounds: box }
    if (disk) {
      table.city.disk = result.disk = disk
      result.inside = 0
      for (let i = 0; i < result.records; i++)
        if (1000 * distanceKM(disk.lon, disk.lat, table.lon[i], table.lat[i]) <= disk.reverseMetres)
          result.inside++
    }
    return { ...result, bytes: encode(table, radius) }
  }
  return fit === undefined ? build(bounds) : fitDisk(options, build)
}

export function area(options) {
  const { cc, registers, world } = options
  const layers = new Map()
  try {
    if (registers) layers.set("reg", openWorld(join(registers, cc)))
    layers.set("osm", openWorld(world))
    const result = extract(options, layers)
    if (!result && options.fit) throw Error("No usable neighborhood fits. Increase --fit or --km")
    if (!result) throw Error("No numbered street addresses in this area")
    return result
  } finally {
    for (const db of layers.values()) db.close()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      box: { type: "string" },
      place: { type: "string" },
      near: { type: "string" },
      fit: { type: "string" },
      km: { type: "string" },
      towns: { type: "string", default: join(root, "towns") },
      cc: { type: "string" },
      name: { type: "string" },
      out: { type: "string" },
      compact: { type: "boolean" },
      radius: { type: "string", default: "2" },
      world: { type: "string", default: join(root, "atlas") },
      registers: { type: "string" },
    },
  })
  if (!values.out || [values.box, values.place, values.near].filter(Boolean).length !== 1)
    throw Error("Supply --out and one of --place, --near=lon,lat or --box=west,south,east,north")
  const km = Number(values.km)
  let location = { name: values.name, cc: values.cc }
  if (values.place) location = placeArea(values.towns, values.place, km)
  else if (values.near) {
    const center = values.near.split(",")
    if (center.length !== 2 || center.some((s) => !s.trim())) throw Error("Use --near=lon,lat")
    Object.assign(location, windowAround(Number(center[0]), Number(center[1]), km))
  } else location.bounds = values.box.split(",").map(Number)
  const fit = values.fit === undefined ? undefined : Number(values.fit)
  const { bytes, ...info } = area({
    ...location,
    world: values.world,
    registers: values.registers,
    compact: values.compact,
    fit,
    radius: Number(values.radius),
  })
  writeFileSync(values.out, bytes)
  console.log({ name: location.name, cc: location.cc, ...info, bytes: bytes.length, file: values.out })
}
