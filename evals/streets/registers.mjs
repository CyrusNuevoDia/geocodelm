import { alternateCities, alternateStreets } from "./labels.mjs"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { plain, streetKey } from "./names.mjs"
import { openWorld, localities, bounds, distanceKM } from "./world.mjs"

function variants(cc, name) {
  switch (cc) {
    case "US":
      return name.replace(/^(?:city|town|village|borough) of /i, "")
    case "DE":
      return name.replace(/, (?:Stadt|Landeshauptstadt|Hansestadt|Gemeinde|Kreisstadt|Markt)$/i, "")
    case "FR":
      return name.replace(/\s+\d+(?:e|er|ème)?\s+arrondissement$/i, "")
    default:
      return name
  }
}

function add(map, key, value) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(value)
}

export function openRegisters(root) {
  const catalog = JSON.parse(readFileSync(join(root, "catalog.json")))
  const byCity = new Map(),
    bilingual = new Map(),
    byCell = new Map()
  for (const cc of Object.keys(catalog)) {
    const { names, cells } = localities(join(root, cc))
    for (const city of names) {
      const key = plain(city)
      if (!key) continue
      add(byCity, key, { cc, city })
      if (/^(?:ES|CH|SI|CA)$/.test(cc)) {
        const labels = city.split(/\/|\s+[-–—]\s+/)
        if (labels.length > 1) for (const label of labels) add(bilingual, plain(label), { cc, city })
      }
      const alias = plain(variants(cc, city))
      if (alias && alias !== key) add(byCity, alias, { cc, city })
    }
    for (const cell of cells) add(byCell, cell, cc)
  }
  // Keep just the recent country files hot. A city name alone can still
  // select more than one country.
  const active = new Map()
  function lookup(cc) {
    const db = active.get(cc)
    if (db) active.delete(cc)
    if (active.size >= 24) {
      const oldest = active.keys().next().value
      active.get(oldest).close()
      active.delete(oldest)
    }
    const result = db ?? openWorld(join(root, cc))
    active.set(cc, result)
    return result
  }
  function addresses({ street, number, city }, fallbackTowns) {
    if (!city || (fallbackTowns && !/^\d+(?:[-/ ]?\p{L}{1,3}|[-/]\d+\p{L}?)?$/u.test(number))) return []
    const town = city.split(",")[0].trim()
    const places = byCity.get(plain(city)) ?? byCity.get(plain(town)) ?? []
    const hits = []
    function collect({ cc, city: label }, forms, centre) {
      if (!forms.size) return
      const db = lookup(cc)
      const start = hits.length
      for (const form of forms) {
        const rows = db.addresses(form, number, false, centre ? 16 : Infinity, label, !centre)
        for (const row of rows) {
          if (centre) {
            const km = distanceKM(centre.lon, centre.lat, row.lon, row.lat)
            if (km > 3) continue
          }
          hits.push({ ...row, cc, source: "register", match: fallbackTowns ? "alias" : "direct" })
        }
        if (hits.length > start) return
      }
    }
    for (const p of places) {
      const forms = fallbackTowns ? alternateStreets(p.cc, street) : new Set([street, streetKey(p.cc, street)])
      collect(p, forms)
    }
    if (!fallbackTowns || hits.length) return hits
    const forms = (cc) => new Set([plain(street), streetKey(cc, street), ...alternateStreets(cc, street)])
    for (const p of bilingual.get(plain(town)) ?? []) collect(p, forms(p.cc))
    for (const [cc, ...aliases] of alternateCities(town)) {
      for (const alias of aliases) {
        for (const p of byCity.get(alias) ?? []) if (p.cc === cc) collect(p, forms(cc))
      }
    }
    // A hamlet may be listed under its municipality. In that case require both
    // a gazetteer match and a real address within 3 km of that exact locality.
    if (!hits.length && !places.length) {
      const centre = fallbackTowns.search(city, 1)[0]
      if (centre?.match === "exact" && catalog[centre.cc]) collect(centre, forms(centre.cc), centre)
    }
    return hits
  }
  function reverse(lon, lat, limit = 5, radius = 100) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    const { from, to, ranges } = bounds(lon, lat, radius)
    const countries = new Set()
    for (let y = from; y <= to; y++) {
      for (const [lo, hi] of ranges) {
        for (let x = Math.floor(180 + lo); x <= Math.floor(180 + hi); x++) {
          for (const cc of byCell.get(y * 361 + x) ?? []) countries.add(cc)
        }
      }
    }
    const hits = []
    for (const cc of countries) {
      for (const row of lookup(cc).reverse(lon, lat, limit, radius)) {
        hits.push({ ...row, cc, source: "register", match: "nearest" })
      }
    }
    return hits.sort((a, b) => a.distance - b.distance).slice(0, limit)
  }
  function close() {
    for (const db of active.values()) db.close()
  }
  return { addresses, reverse, close }
}
