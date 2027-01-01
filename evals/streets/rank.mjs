import { plain } from "./names.mjs"

const rad = Math.PI / 180
const radius = 100 / 6371000
const threshold = Math.sin(radius / 2) ** 2

// Only compare equally ranked, literal matches. Multiple units can share one
// address and coordinates, so count their support before deduplicating results.
export function preferred(hits, parts, towns) {
  if (hits.length < 2 || !parts.city) return
  const matches = hits.filter(
    (h) => (h.street || h.place) === parts.street && h.number === parts.number && h.city === parts.city,
  )
  if (matches.length !== hits.length) return
  const points = new Map()
  for (const hit of hits) {
    const key = hit.lon + "," + hit.lat
    if (points.has(key)) points.get(key).count++
    else points.set(key, { hit, count: 1, cosine: Math.cos(hit.lat * rad) })
  }
  if (points.size < 2) return
  const tied = []
  let support = 0
  for (const a of points.values()) {
    let count = 0
    for (const b of points.values()) {
      const dy = (a.hit.lat - b.hit.lat) * rad
      if (Math.abs(dy) > radius) continue
      const dx = (a.hit.lon - b.hit.lon) * rad
      if (Math.sin(dy / 2) ** 2 + a.cosine * b.cosine * Math.sin(dx / 2) ** 2 <= threshold) count += b.count
    }
    if (count > support) {
      tied.length = 0
      support = count
    }
    if (count === hits.length) return a.hit
    if (count === support) tied.push(a.hit)
  }
  if (tied.length < 2) return tied[0]

  // With equal local support, prefer the point nearer an exact locality.
  // A remote namesake supplies no evidence for competing addresses.
  let best = tied[0],
    nearest = 45
  for (const c of towns.search(parts.city, 5)) {
    if (c.match !== "exact") continue
    const cosine = Math.cos(c.lat * rad)
    for (const hit of tied) {
      const dx = Math.abs(c.lon - hit.lon)
      const km = 111.195 * Math.hypot(c.lat - hit.lat, Math.min(dx, 360 - dx) * cosine)
      if (km < nearest) {
        nearest = km
        best = hit
      }
    }
  }
  return best
}

// Pass every co-located record of the winning geometry class before truncation.
export function preferredNumber(hits) {
  const counts = new Map()
  for (const hit of hits) {
    const key = plain(hit.number)
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let best,
    support = 0
  for (const hit of hits) {
    const score = counts.get(plain(hit.number)) + (hit.city ? 0.5 : 0) + (hit.postcode ? 0.25 : 0)
    if (score > support) {
      best = hit
      support = score
    }
  }
  return best
}

// A prefix can match several records in one block. Surface corroborated
// results first, then reserve other slots for geographically distinct ones.
export function completions(q, hits, limit) {
  const start = q.trimStart(),
    space = start.indexOf(" ")
  const number = start.slice(0, space),
    text = start.slice(space + 1),
    key = text.toLowerCase()
  const sorted = hits
    .map((hit) => {
      const name = hit.street || hit.place
      const suffix = name.slice(text.length)
      const quality = name.startsWith(text)
        ? 8
        : name.toLowerCase().startsWith(key)
          ? 4.5
          : name.startsWith(text.trim())
            ? 3
            : 1
      const core = quality + (hit.number === number ? 8 : 4) + (hit.street ? 3 : 0) + (hit.node ? 5 : 0)
      const tail = 0.45 * Math.max(0, suffix.length - 5)
      const score =
        core +
        (hit.city ? 5 : 0) +
        (hit.postcode ? 0.5 : 0) -
        tail +
        (/^[\s\-./,]/.test(suffix) ? 0.5 : 0) +
        (name === text ? 2 : 0)
      return { hit, score, core }
    })
    .sort((a, b) => b.score - a.score)
  const clusters = []
  for (const item of sorted) {
    const h = item.hit
    const c = Math.cos(h.lat * rad)
    const near = clusters.find(
      ({ hit: p }) =>
        Math.abs(p.lat - h.lat) * rad <= radius && Math.hypot(p.lat - h.lat, (p.lon - h.lon) * c) * 111195 <= 100,
    )
    if (near) near.support += Math.exp(item.core - near.core)
    else clusters.push({ ...item, support: 1 })
  }
  for (const p of clusters) p.score += Math.log(p.support)

  const out = []
  while (out.length < limit && clusters.length) {
    let best = 0
    for (let i = 1; i < clusters.length; i++) if (clusters[i].score > clusters[best].score) best = i
    const [{ hit }] = clusters.splice(best, 1)
    out.push(hit)
    for (const p of clusters) {
      if (hit.street && p.hit.street === hit.street) p.score -= 0.4
      if (hit.city && p.hit.city === hit.city) p.score -= 0.2
    }
  }
  for (const { hit } of sorted) {
    if (out.length >= limit) break
    if (!out.includes(hit)) out.push(hit)
  }
  return out
}
