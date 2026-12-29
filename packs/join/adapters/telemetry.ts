import type { Nearby, ReverseOptions } from "../dist/index.js"

export type ReverseSource = {
  reverseGeocode(lat: number, lng: number, options?: ReverseOptions): Promise<Nearby | null>
  reverseGeocodeBatch(points: readonly { lat: number; lng: number }[], options?: ReverseOptions): Promise<(Nearby | null)[]>
}

export type ExifGps = {
  lat: number
  lng: number
  altitudeMeters?: number
  timestamp?: string
}

export type PhotoLocation = ExifGps & {
  place: Nearby | null
}

export type TelemetryPoint = {
  lat: number
  lng: number
  ele?: number
  time?: string
  name?: string
}

export type EnrichedPoint = TelemetryPoint & {
  place: Nearby | null
}

export type TrackPlaceSummary = {
  name: string
  region: string | null
  country: string
  timezone: string | null
  count: number
}

export type TrackStop = {
  name: string
  region: string | null
  country: string
  timezone: string | null
  startIndex: number
  endIndex: number
  pointCount: number
  startTime?: string
  endTime?: string
}

export type TrackSummary = {
  pointCount: number
  matchedCount: number
  countries: string[]
  timezones: string[]
  places: TrackPlaceSummary[]
  stops: TrackStop[]
}

export type TrackEnrichOptions = ReverseOptions

export type EnrichedTrack = {
  points: EnrichedPoint[]
  summary: TrackSummary
}

export type GeoJsonPosition = readonly number[]

export type GeoJsonGeometry =
  | { type: "Point"; coordinates: GeoJsonPosition }
  | { type: "LineString"; coordinates: readonly GeoJsonPosition[] }
  | { type: "MultiPoint"; coordinates: readonly GeoJsonPosition[] }
  | { type: string; coordinates?: unknown }

export type GeoJsonFeatureInput = {
  type: "Feature"
  id?: string | number
  bbox?: readonly number[]
  geometry: GeoJsonGeometry | null
  properties: Record<string, unknown> | null
}

export type GeoJsonFeatureCollectionInput = {
  type: "FeatureCollection"
  bbox?: readonly number[]
  features: readonly GeoJsonFeatureInput[]
}

export type GeoJsonInput = GeoJsonFeatureInput | GeoJsonFeatureCollectionInput

export type GeoJsonPlace = Pick<Nearby, "name" | "formatted" | "region" | "country" | "timezone" | "match" | "distanceKm">

export type GeoJsonTrackSummary = {
  startPlace: GeoJsonPlace | null
  endPlace: GeoJsonPlace | null
  countries: string[]
  timezones: string[]
  pointCount: number
  matchedCount: number
}

export type EnrichedGeoJsonFeature = Omit<GeoJsonFeatureInput, "properties"> & {
  properties: Record<string, unknown> & { geocodelm?: GeoJsonPlace | GeoJsonTrackSummary | null }
}

export type EnrichedGeoJsonFeatureCollection = Omit<GeoJsonFeatureCollectionInput, "features"> & {
  features: EnrichedGeoJsonFeature[]
}

export type EnrichedGeoJson = EnrichedGeoJsonFeature | EnrichedGeoJsonFeatureCollection

export function extractExifGps(bytes: ArrayBuffer | Uint8Array): ExifGps | null {
  try {
    const view = bytes instanceof Uint8Array
      ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : bytes instanceof ArrayBuffer
        ? new DataView(bytes)
        : null
    if (!view || view.byteLength < 4 || view.getUint16(0, false) !== 0xFFD8) return null

    const end = view.byteLength
    let pos = 2
    while (pos < end) {
      if (view.getUint8(pos) !== 0xFF) return null
      while (pos < end && view.getUint8(pos) === 0xFF) pos++
      if (pos >= end) return null
      const marker = view.getUint8(pos++)
      if (marker === 0xD9 || marker === 0xDA) return null
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue
      if (pos + 2 > end) return null
      const segLen = view.getUint16(pos, false)
      if (segLen < 2 || pos + segLen > end) return null
      // APP1 with "Exif\0\0" header followed by at least an 8-byte TIFF header.
      if (
        marker === 0xE1 &&
        segLen >= 16 &&
        view.getUint32(pos + 2, false) === 0x45786966 &&
        view.getUint16(pos + 6, false) === 0x0000
      ) {
        const gps = parseTiffGps(view, pos + 8, pos + segLen)
        if (gps) return gps
      }
      pos += segLen
    }
    return null
  } catch {
    return null
  }
}

export function parseGpxTrack(xml: string): TelemetryPoint[] {
  if (!xml) return []
  const hasCdata = xml.includes("<![CDATA[")
  const points: TelemetryPoint[] = []
  const openRe = /<(?:!--[\s\S]*?--|!\[CDATA\[[\s\S]*?\]\]>|((?:[\w-]+:)?(?:trkpt|wpt|rtept))(?=[\s/>])([^>]*)>)/gi
  let match: RegExpExecArray | null

  while ((match = openRe.exec(xml)) !== null) {
    const tagName = match[1]
    if (!tagName) continue
    const attrs = match[2]
    let body = ""

    let attrEnd = attrs.length
    while (attrEnd > 0 && attrs.charCodeAt(attrEnd - 1) <= 32) attrEnd--
    if (attrEnd === 0 || attrs.charCodeAt(attrEnd - 1) !== 47) {
      const closePrefix = "</" + tagName
      const closeStart = hasCdata
        ? findCloseTag(xml, openRe.lastIndex, closePrefix)
        : xml.indexOf(closePrefix, openRe.lastIndex)
      if (closeStart !== -1) {
        const closeEnd = xml.indexOf(">", closeStart + closePrefix.length)
        if (closeEnd !== -1) {
          body = xml.slice(openRe.lastIndex, closeStart)
          openRe.lastIndex = closeEnd + 1
        }
      }
    }

    const latMatch = LAT_RE.exec(attrs)
    const lonMatch = LON_RE.exec(attrs)
    if (!latMatch || !lonMatch) continue
    const latRaw = (latMatch[1] ?? latMatch[2]).trim()
    const lonRaw = (lonMatch[1] ?? lonMatch[2]).trim()
    if (!latRaw || !lonRaw) continue
    const lat = Number(latRaw)
    const lng = Number(lonRaw)
    if (!isValidCoord(lat, lng)) continue

    const point: TelemetryPoint = { lat, lng }
    if (body && body.includes("<")) {
      const eleRaw = readChildTag(body, "ele", ELE_RE)
      if (eleRaw) {
        const ele = Number(eleRaw)
        if (Number.isFinite(ele)) point.ele = ele
      }
      const time = readChildTag(body, "time", TIME_RE)
      if (time) point.time = time
      const nameRaw = readChildTag(body, "name", NAME_RE)
      if (nameRaw) {
        const name = decodeXmlText(nameRaw)
        if (name) point.name = name
      }
    }
    points.push(point)
  }

  return points
}

export function reverseExifPhoto(reverse: ReverseSource, bytes: ArrayBuffer | Uint8Array, options?: ReverseOptions): Promise<PhotoLocation | null> {
  const gps = extractExifGps(bytes)
  if (!gps) return Promise.resolve(null)
  return reverse.reverseGeocode(gps.lat, gps.lng, options).then((place) => ({ ...gps, place }))
}

export function enrichGpxTrack(reverse: ReverseSource, xml: string, options?: TrackEnrichOptions): Promise<EnrichedTrack> {
  const parsed = parseGpxTrack(xml)
  return reverse.reverseGeocodeBatch(parsed, options).then((hits) => {
    const points = parsed as EnrichedPoint[]
    const countries: string[] = []
    const seenCountries = new Set<string>()
    const timezones: string[] = []
    const seenTimezones = new Set<string>()
    const placeMap = new Map<string, TrackPlaceSummary>()
    const stops: TrackStop[] = []
    let matchedCount = 0
    let lastStopKey = ""

    for (let i = 0; i < points.length; i++) {
      const pt = points[i]
      const place = hits[i] ?? null
      pt.place = place
      if (!place) {
        lastStopKey = ""
        continue
      }
      matchedCount++

      if (!seenCountries.has(place.country)) {
        seenCountries.add(place.country)
        countries.push(place.country)
      }
      if (place.timezone && !seenTimezones.has(place.timezone)) {
        seenTimezones.add(place.timezone)
        timezones.push(place.timezone)
      }

      const key = `${place.country}\0${place.region ?? ""}\0${place.name}`
      const existing = placeMap.get(key)
      if (existing) {
        existing.count++
      } else {
        placeMap.set(key, {
          name: place.name,
          region: place.region,
          country: place.country,
          timezone: place.timezone,
          count: 1,
        })
      }

      if (key === lastStopKey && stops.length > 0) {
        const current = stops[stops.length - 1]
        current.endIndex = i
        current.pointCount++
        if (pt.time) current.endTime = pt.time
      } else {
        lastStopKey = key
        const stop: TrackStop = {
          name: place.name,
          region: place.region,
          country: place.country,
          timezone: place.timezone,
          startIndex: i,
          endIndex: i,
          pointCount: 1,
        }
        if (pt.time) {
          stop.startTime = pt.time
          stop.endTime = pt.time
        }
        stops.push(stop)
      }
    }

    const places = [...placeMap.values()].sort((a, b) => b.count - a.count)
    return {
      points,
      summary: {
        pointCount: parsed.length,
        matchedCount,
        countries,
        timezones,
        places,
        stops,
      },
    }
  })
}

export function enrichGeoJson(reverse: ReverseSource, geojson: GeoJsonInput, options?: ReverseOptions): Promise<EnrichedGeoJson> {
  const isCollection = geojson.type === "FeatureCollection"
  const inputFeatures = isCollection ? geojson.features : [geojson]
  const batchPoints: { lat: number; lng: number }[] = []
  type Plan = { kind: "point"; index: number } | { kind: "track"; indices: number[] } | { kind: "pass" }
  const plans: Plan[] = new Array(inputFeatures.length)

  for (let i = 0; i < inputFeatures.length; i++) {
    const geom = inputFeatures[i].geometry
    if (!geom) {
      plans[i] = { kind: "pass" }
      continue
    }
    if (geom.type === "Point" && Array.isArray(geom.coordinates)) {
      const pos = geom.coordinates as GeoJsonPosition
      const lng = pos[0]
      const lat = pos[1]
      if (pos.length >= 2 && isValidCoord(lat, lng)) {
        plans[i] = { kind: "point", index: batchPoints.length }
        batchPoints.push({ lat, lng })
      } else {
        plans[i] = { kind: "point", index: -1 }
      }
    } else if ((geom.type === "LineString" || geom.type === "MultiPoint") && Array.isArray(geom.coordinates)) {
      const coords = geom.coordinates as readonly GeoJsonPosition[]
      const indices: number[] = new Array(coords.length)
      for (let j = 0; j < coords.length; j++) {
        const pos = coords[j]
        if (Array.isArray(pos) && pos.length >= 2 && isValidCoord(pos[1], pos[0])) {
          indices[j] = batchPoints.length
          batchPoints.push({ lat: pos[1], lng: pos[0] })
        } else {
          indices[j] = -1
        }
      }
      plans[i] = { kind: "track", indices }
    } else {
      plans[i] = { kind: "pass" }
    }
  }

  return reverse.reverseGeocodeBatch(batchPoints, options).then((hits) => {
    const features: EnrichedGeoJsonFeature[] = new Array(inputFeatures.length)
    for (let i = 0; i < inputFeatures.length; i++) {
      const feature = inputFeatures[i]
      const plan = plans[i]
      const baseProps = feature.properties ? { ...feature.properties } : {}

      if (plan.kind === "point") {
        const place = plan.index >= 0 ? hits[plan.index] ?? null : null
        features[i] = { ...feature, properties: { ...baseProps, geocodelm: toGeoJsonPlace(place) } }
      } else if (plan.kind === "track") {
        const { indices } = plan
        const countries: string[] = []
        const seenCountries = new Set<string>()
        const timezones: string[] = []
        const seenTimezones = new Set<string>()
        let matchedCount = 0

        for (let j = 0; j < indices.length; j++) {
          const idx = indices[j]
          if (idx < 0) continue
          const hit = hits[idx]
          if (!hit) continue
          matchedCount++
          if (!seenCountries.has(hit.country)) {
            seenCountries.add(hit.country)
            countries.push(hit.country)
          }
          if (hit.timezone && !seenTimezones.has(hit.timezone)) {
            seenTimezones.add(hit.timezone)
            timezones.push(hit.timezone)
          }
        }

        const firstIdx = indices.length > 0 ? indices[0] : -1
        const lastIdx = indices.length > 0 ? indices[indices.length - 1] : -1
        const trackSummary: GeoJsonTrackSummary = {
          startPlace: firstIdx >= 0 ? toGeoJsonPlace(hits[firstIdx] ?? null) : null,
          endPlace: lastIdx >= 0 ? toGeoJsonPlace(hits[lastIdx] ?? null) : null,
          countries,
          timezones,
          pointCount: indices.length,
          matchedCount,
        }
        features[i] = { ...feature, properties: { ...baseProps, geocodelm: trackSummary } }
      } else {
        features[i] = { ...feature, properties: baseProps }
      }
    }

    return isCollection ? { ...geojson, features } : features[0]
  })
}

const LAT_RE = /\blat\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const LON_RE = /\blon\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const ELE_RE = /<(?:[\w-]+:)?ele(?:\s[^>]*)?>([^<]*)<\/(?:[\w-]+:)?ele\s*>/i
const TIME_RE = /<(?:[\w-]+:)?time(?:\s[^>]*)?>([^<]*)<\/(?:[\w-]+:)?time\s*>/i
const NAME_RE = /<(?:[\w-]+:)?name(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?name\s*>/i

function findCloseTag(source: string, from: number, closePrefix: string): number {
  let pos = from
  while (true) {
    const closeIdx = source.indexOf(closePrefix, pos)
    if (closeIdx === -1) return -1
    const cdataIdx = source.indexOf("<![CDATA[", pos)
    if (cdataIdx === -1 || cdataIdx > closeIdx) return closeIdx
    const cdataEnd = source.indexOf("]]>", cdataIdx + 9)
    if (cdataEnd === -1) return -1
    pos = cdataEnd + 3
  }
}

function readChildTag(body: string, tag: string, fallbackRe: RegExp): string {
  const open = "<" + tag + ">"
  const start = body.indexOf(open)
  if (start !== -1) {
    const end = body.indexOf("</" + tag + ">", start + open.length)
    if (end !== -1) return body.slice(start + open.length, end).trim()
  }
  if (!body.includes(tag) && !body.includes(tag.toUpperCase())) return ""
  const m = fallbackRe.exec(body)
  return m ? m[1].trim() : ""
}

function isValidCoord(lat: number, lng: number): boolean {
  return typeof lat === "number" && typeof lng === "number" &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

function decodeXmlText(raw: string): string {
  const text = raw.trim()
  if (text.startsWith("<![CDATA[") && text.endsWith("]]>")) {
    return text.slice(9, -3).trim()
  }
  if (!text.includes("&")) return text
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, entity: string) => {
    if (entity === "amp") return "&"
    if (entity === "lt") return "<"
    if (entity === "gt") return ">"
    if (entity === "quot") return '"'
    if (entity === "apos") return "'"
    const code = entity[1] === "x" || entity[1] === "X"
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : `&${entity};`
  })
}

function toGeoJsonPlace(place: Nearby | null): GeoJsonPlace | null {
  if (!place) return null
  return {
    name: place.name,
    formatted: place.formatted,
    region: place.region,
    country: place.country,
    timezone: place.timezone,
    match: place.match,
    distanceKm: place.distanceKm,
  }
}

function parseTiffGps(view: DataView, tiffStart: number, tiffEnd: number): ExifGps | null {
  const tiffLen = tiffEnd - tiffStart
  if (tiffLen < 8) return null

  const order = view.getUint16(tiffStart, false)
  const le = order === 0x4949 ? true : order === 0x4D4D ? false : null
  if (le === null || view.getUint16(tiffStart + 2, le) !== 42) return null

  const ifd0 = view.getUint32(tiffStart + 4, le)
  if (ifd0 < 8 || ifd0 > tiffLen - 2) return null

  const count0 = view.getUint16(tiffStart + ifd0, le)
  let gpsIfd = -1
  for (let i = 0; i < count0; i++) {
    const entry = ifd0 + 2 + i * 12
    if (entry > tiffLen - 12) break
    if (view.getUint16(tiffStart + entry, le) === 0x8825) {
      const type = view.getUint16(tiffStart + entry + 2, le)
      const valCount = view.getUint32(tiffStart + entry + 4, le)
      if (valCount >= 1 && type === 4) gpsIfd = view.getUint32(tiffStart + entry + 8, le)
      else if (valCount >= 1 && type === 3) gpsIfd = view.getUint16(tiffStart + entry + 8, le)
      break
    }
  }
  if (gpsIfd < 8 || gpsIfd > tiffLen - 2) return null

  function valueOffset(entry: number, byteSize: number): number {
    if (byteSize <= 0 || byteSize > tiffLen) return -1
    if (byteSize <= 4) return tiffStart + entry + 8
    const rel = view.getUint32(tiffStart + entry + 8, le!)
    return rel <= tiffLen - byteSize ? tiffStart + rel : -1
  }

  function readAscii(entry: number, valCount: number): string | null {
    if (valCount === 0 || valCount > tiffLen) return null
    const off = valueOffset(entry, valCount)
    if (off < 0) return null
    let out = ""
    for (let j = 0; j < valCount; j++) {
      const b = view.getUint8(off + j)
      if (b === 0) break
      out += String.fromCharCode(b)
    }
    return out.trim()
  }

  function readRationals(entry: number, type: number, valCount: number, needed: number): number[] | null {
    if ((type !== 5 && type !== 10) || valCount < needed || valCount > 64) return null
    const off = valueOffset(entry, valCount * 8)
    if (off < 0) return null
    const signed = type === 10
    const values: number[] = new Array(needed)
    for (let k = 0; k < needed; k++) {
      const pos = off + k * 8
      const num = signed ? view.getInt32(pos, le!) : view.getUint32(pos, le!)
      const den = signed ? view.getInt32(pos + 4, le!) : view.getUint32(pos + 4, le!)
      if (den === 0) return null
      const v = num / den
      if (!Number.isFinite(v)) return null
      values[k] = v
    }
    return values
  }

  const gpsCount = view.getUint16(tiffStart + gpsIfd, le)
  let latRef: string | null = null
  let lngRef: string | null = null
  let latDms: number[] | null = null
  let lngDms: number[] | null = null
  let altRef = 0
  let altVal: number | null = null
  let dateStamp: string | null = null
  let timeStamp: number[] | null = null

  for (let i = 0; i < gpsCount; i++) {
    const entry = gpsIfd + 2 + i * 12
    if (entry > tiffLen - 12) return null
    const tag = view.getUint16(tiffStart + entry, le)
    const type = view.getUint16(tiffStart + entry + 2, le)
    const valCount = view.getUint32(tiffStart + entry + 4, le)

    switch (tag) {
      case 0x0001:
        if (type === 2) latRef = readAscii(entry, valCount)?.toUpperCase() ?? null
        break
      case 0x0002:
        latDms = readRationals(entry, type, valCount, 3)
        break
      case 0x0003:
        if (type === 2) lngRef = readAscii(entry, valCount)?.toUpperCase() ?? null
        break
      case 0x0004:
        lngDms = readRationals(entry, type, valCount, 3)
        break
      case 0x0005:
        if ((type === 1 || type === 3) && valCount >= 1) {
          altRef = type === 1 ? view.getUint8(tiffStart + entry + 8) : view.getUint16(tiffStart + entry + 8, le)
        }
        break
      case 0x0006: {
        const r = readRationals(entry, type, valCount, 1)
        if (r) altVal = r[0]
        break
      }
      case 0x0007:
        timeStamp = readRationals(entry, type, valCount, 3)
        break
      case 0x001D:
        if (type === 2 && valCount >= 10) dateStamp = readAscii(entry, valCount)
        break
    }
  }

  if (!latDms || !lngDms || (latRef !== "N" && latRef !== "S") || (lngRef !== "E" && lngRef !== "W")) {
    return null
  }

  const rawLat = latDms[0] + latDms[1] / 60 + latDms[2] / 3600
  const rawLng = lngDms[0] + lngDms[1] / 60 + lngDms[2] / 3600
  const lat = rawLat === 0 ? 0 : latRef === "S" ? -Math.abs(rawLat) : rawLat
  const lng = rawLng === 0 ? 0 : lngRef === "W" ? -Math.abs(rawLng) : rawLng
  if (!isValidCoord(lat, lng)) return null

  const result: ExifGps = { lat, lng }
  if (altVal !== null) {
    result.altitudeMeters = altVal === 0 ? 0 : altRef === 1 || altRef === 3 ? -Math.abs(altVal) : altVal
  }
  if (dateStamp) {
    const dm = /^(\d{4}):(\d{2}):(\d{2})$/.exec(dateStamp)
    if (dm) {
      const y = Number(dm[1])
      const mo = Number(dm[2])
      const d = Number(dm[3])
      const dayMs = Date.UTC(y, mo - 1, d)
      const check = new Date(dayMs)
      if (check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d) {
        if (timeStamp) {
          const [h, mi, s] = timeStamp
          const totalMs = Math.round(((h * 60 + mi) * 60 + s) * 1000)
          if (h >= 0 && mi >= 0 && s >= 0 && totalMs >= 0 && totalMs < 86_400_000) {
            result.timestamp = new Date(dayMs + totalMs).toISOString().replace(".000Z", "Z")
          }
        } else {
          result.timestamp = `${dm[1]}-${dm[2]}-${dm[3]}`
        }
      }
    }
  }

  return result
}
