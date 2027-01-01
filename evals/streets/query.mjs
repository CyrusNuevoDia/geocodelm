import { openRegisters } from "./registers.mjs"
import { preferred, completions } from "./rank.mjs"
import { numberKey, plain, streetForms } from "./names.mjs"
import { openWorld, distanceKM } from "./world.mjs"
import { openTowns } from "./towns.mjs"

// Consider both address orders, preserving spaces in unit labels, street names
// that contain digits, and commas that are part of a label.
function* parse(q) {
  const fields = q.split(/[,，]/)
  const ends = fields.length === 1 ? [1] : Array.from({ length: fields.length - 1 }, (_, i) => i + 1)
  for (const end of ends) {
    const text = fields.slice(0, end).join(",").trim()
    const city = fields.slice(end).join(",").trim()
    yield* splits(text.split(/\s+/), city)
  }
}

function* splits(parts, city) {
  for (let j = 1; j < parts.length; j++) {
    const first = parts.slice(0, j).join(" "),
      last = parts.slice(j).join(" ")
    if (city || /\p{N}/u.test(last)) yield { street: first, number: last, city, lead: false }
    if (/\p{N}/u.test(first)) yield { street: last, number: first, city, lead: true }
  }
}

// Folding punctuation for retrieval makes 1/20 and 120 collide. Check
// the numeric components before treating either as a house match.
function sameNumber(a, b) {
  if (a === b) return true
  if (!/\d\D+\d/.test(a) && !/\d\D+\d/.test(b)) return true
  return numberKey("", a) === numberKey("", b)
}

const literal = (s) => s.toLowerCase().trim()
const numberScore = (s, t) => (s === t ? 4 : literal(s) === literal(t) ? 3 : 1)

function rank(hit, { street, number, city }, prefix) {
  const name = hit.street || hit.place
  let score = numberScore(hit.number, number)
  if (name === street) score += 4
  else if (literal(name) === literal(street)) score += 3
  else if (prefix) {
    if (name.startsWith(street)) score += 2
    else if (literal(name).startsWith(literal(street))) score += 1
  }
  if (city) {
    if (hit.city === city) score += 25
    else if (hit.city && plain(hit.city) === plain(city)) score += 20
    else if (hit.city && plain(hit.city) === plain(city.split(",")[0])) score += 15
    else if (hit.city) score -= 4
  }
  if (hit.city) score += 0.3
  if (hit.node) score += 0.45
  if (hit.postcode) score += 0.1
  if (prefix) score -= 0.02 * Math.abs(name.length - street.length)
  return score
}

export function openGeocoder(worldDir, townDir, registerDir) {
  const registers = registerDir && openRegisters(registerDir)
  const world = openWorld(worldDir)
  const towns = openTowns(townDir)
  function localMatches(parts, street) {
    const { number, city, lead } = parts
    const prefix = !city && lead
    let cache
    const nearby = () =>
      (cache ??= towns
        .search(city, 5)
        .filter((p) => p.match === "exact")
        .map((c) => ({ ...c, km: Math.max(5, Math.min(45, Math.sqrt(c.population) / 50)) })))
    const hits = world
      .addresses(street, number, prefix, prefix ? 100 : Infinity, city, false, nearby)
      .filter((h) => sameNumber(h.number, number))
    if (!city || !hits.length) return hits
    const labels = new Set([plain(city), plain(city.split(",")[0])])
    const direct = hits.filter((p) => labels.has(plain(p.city)) || (p.postcode && labels.has(plain(p.postcode))))
    if (direct.length) return direct
    // Missing city tags and postal districts are common. A nearby gazetteer
    // match can support the request, a homonym in another town cannot.
    const centres = nearby()
    return hits.filter((p) =>
      centres.some((c) => {
        const km = distanceKM(c.lon, c.lat, p.lon, p.lat)
        return km <= c.km
      }),
    )
  }
  function search(input, limit = 5) {
    const q = input.trim()
    if (!q || limit <= 0) return []
    const numeric = /\p{N}/u.test(q)
    const fallback = () => towns.search(input, limit)
    if (!numeric && (!q.includes(",") || towns.country(q.split(",").at(-1).trim()))) return fallback()
    const candidates = []
    const options = Array.from(parse(q))
    for (const parts of options) {
      const prefix = !parts.city && parts.lead
      const hits = localMatches(parts, parts.street)
      for (const hit of hits) candidates.push({ hit, parts, score: rank(hit, parts, prefix) })
    }
    // A locality may follow the address without a comma. Require the full
    // street, number and locality to occur together in the address index.
    if (!candidates.length && numeric && !/[,，]/.test(q)) {
      const words = q.split(/\s+/)
      for (let i = 2; i < words.length; i++) {
        const city = words.slice(i).join(" ")
        if (!world.hasCity(city)) continue
        for (const parts of splits(words.slice(0, i), city)) {
          const hits = world.addresses(parts.street, parts.number, false, Infinity, city, true)
          for (const hit of hits) {
            // The posting key alone cannot distinguish a unit from a longer number.
            if (!sameNumber(hit.number, parts.number)) continue
            candidates.push({ hit, parts, score: rank(hit, parts, false) })
          }
        }
      }
    }
    if (!candidates.length) {
      for (const parts of options) {
        if (!parts.city) continue
        for (const form of streetForms(parts.street)) {
          for (const hit of localMatches(parts, form))
            candidates.push({ hit, parts, score: rank(hit, parts, false) })
        }
      }
    }
    if (registers && !candidates.some((c) => c.score >= 21)) {
      for (const fallbackTowns of [null, towns]) {
        if (fallbackTowns && candidates.length) break
        for (const parts of options) {
          if (!parts.city) continue
          for (const hit of registers.addresses(parts, fallbackTowns)) {
            // The country directory also recognizes administrative prefixes.
            if (!sameNumber(hit.number, parts.number)) continue
            const score = rank(hit, { ...parts, city: hit.city }, false)
            candidates.push({ hit, parts, score })
          }
        }
      }
    }
    if (!candidates.length) {
      const places = fallback()
      // Some towns contain numbers. Keep a country-qualified town match,
      // without silently replacing a failed street query by a different town.
      return numeric && q.includes(",") ? places.filter((p) => p.countryMatch && p.match !== "prefix") : places
    }
    const first = candidates[0].parts
    if (!first.city && first.lead && !first.number.includes(" ") && candidates.every((c) => c.parts === first)) {
      return completions(
        input,
        candidates.map((c) => c.hit),
        limit,
      )
    }
    candidates.sort((a, b) => b.score - a.score)
    const tied = candidates.filter((c) => c.score === candidates[0].score)
    const chosen = preferred(
      tied.map((c) => c.hit),
      candidates[0].parts,
      towns,
    )
    const best = chosen ? [chosen] : []
    for (const { hit } of candidates) {
      if (best.some((p) => p.lon === hit.lon && p.lat === hit.lat && p.number === hit.number)) continue
      best.push(hit)
      if (best.length >= limit) break
    }
    return best.slice(0, limit)
  }
  function reverse(lon, lat, limit = 5, radius = 100) {
    const hits = world.reverse(lon, lat, limit, radius)
    if (!registers) return hits
    const merged = hits.concat(registers.reverse(lon, lat, limit, radius))
    return merged.sort((a, b) => a.distance - b.distance).slice(0, limit)
  }
  return {
    search,
    reverse,
    close() {
      world.close()
      registers?.close()
    },
  }
}
