import { matchesRegion } from "../../../models/autocomplete/index.ts"
import type { MatchEvidence } from "../../../models/countries/engine/index.ts"
import { plain, postalKey, softC } from "./spelling.ts"
import { timezoneOf } from "./timezone.ts"
import type { MatchCode, Options, Place, PlaceKind } from "./types.d.ts"

export type Entity = Pick<Place, "name" | "country" | "lat" | "lng" | "postcode"> & {
  region?: string | null
  kind?: PlaceKind
  size?: number
  evidence?: MatchEvidence
  hasStateMark?: boolean
  namedCountry?: boolean
}

const RADIANS = Math.PI / 180
export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(((b.lat - a.lat) * RADIANS) / 2) ** 2 + Math.cos(a.lat * RADIANS) * Math.cos(b.lat * RADIANS) * Math.sin(((b.lng - a.lng) * RADIANS) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export const round = (n: number, scale = 1e4) => Math.round(n * scale) / scale
const locales = new Map<string, Intl.DisplayNames | null>()
export function displayName(code: string, language = "en") {
  // ICU versions disagree on the English name of PS. Preserve the SDK's spelling.
  if (code === "PS" && /^en(?:-|$)/i.test(language)) return "Palestinian Territories"
  try {
    if (!locales.has(language)) {
      if (locales.size >= 32) locales.clear()
      locales.set(language, Intl.DisplayNames?.supportedLocalesOf(language).length ? new Intl.DisplayNames(language, { type: "region", fallback: "none" }) : null)
    }
    return locales.get(language)?.of(code) ?? code
  } catch {
    return code
  }
}

export function describe({ name, region, country, lat, lng, kind = "town", size = 4, postcode }: Entity, { near, language }: Options): Omit<Place, "confidence" | "matchCode"> {
  const clamp = (n: number, max: number) => round(Math.max(-max, Math.min(max, n)))
  const radius = kind === "country" ? 500 : kind === "area" ? 80 : kind === "postcode" ? 5 : kind === "sight" ?
    Math.max(1, Math.min(5, size - 3)) : Math.max(1, Math.min(60, 3.5 * (10 ** size / 100_000) ** 0.45))
  const dy = radius / 111.2, dx = dy / Math.max(0.01, Math.cos(lat * Math.PI / 180))
  const land = displayName(country, language)
  return {
    id: `${country}:${kind}:${plain(postcode ?? name).replaceAll(" ", "-")}:${lat.toFixed(2)},${lng.toFixed(2)}`,
    name, region: region || null, country, kind, lat: round(lat), lng: round(lng),
    timezone: timezoneOf(country, lat, lng, region),
    formatted: kind === "country" ? land : [name, region !== name && region, land].filter(Boolean).join(", "),
    viewport: [clamp(lng - dx, 180), clamp(lat - dy, 85), clamp(lng + dx, 180), clamp(lat + dy, 85)],
    ...(postcode && { postcode }),
    ...(near && { distanceKm: round(kilometres({ lat, lng }, near), 100) }),
  }
}

export function matchCode(text: string, a: Entity, options: Options): MatchCode {
  const { kind, region, country } = a
  // The US pack includes phonetic spellings as aliases. Count the substitution
  // only when it restores the entire canonical town name.
  const city = text.slice(0, a.name.length)
  const phonetic = country === "US" && kind === "town" && softC.test(city) &&
    city.replace(softC, "c").toLowerCase() === a.name.toLowerCase() &&
    (text.length === a.name.length || /[\s,]/.test(text[a.name.length]))
  const evidence = phonetic
    ? { ...a.evidence, exact: false, edits: 1 as const } : a.evidence
  // Some packs return an area for a bare postal code, even for an inferred prefix.
  const postalOnly = kind === "postcode" || evidence?.codeOnly || (evidence?.postcode && postalKey(text) === postalKey(evidence.postcode))
  const name = postalOnly || !evidence ? "inferred" : evidence.exact ? "exact" : "fuzzy"
  const state = kind === "area" && (!region || plain(a.name) === plain(region))
  // State marks describe the query. A runner-up can be in a different state.
  const explicitRegion = region && (a.hasStateMark || /[,،，、]/.test(text)) &&
    text.split(/[,،，、]/).some(part => {
      const key = plain(part.replace(/\s+\d[\d-]*\s*$/, ""))
      if (key === plain(a.name) && kind !== "postcode") return false
      return matchesRegion(country, region, key) || (a.hasStateMark && key.endsWith(" " + plain(region)))
    })
  return {
    country: a.namedCountry || options.country === country ? "exact" : "inferred",
    region: state ? name : !region ? "not_applicable" : explicitRegion ? "exact" : "inferred",
    locality: state || kind === "country" ? "not_applicable" : name,
    postcode: evidence?.guessedCode ? "fuzzy" : evidence?.postcode ? "exact" : a.postcode ? "inferred" : "not_applicable",
    edits: evidence?.edits ?? 0,
  }
}
