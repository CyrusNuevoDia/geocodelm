// The time zone of an answer. A country with one zone is looked up. Elsewhere the region names the zones it has, and among those
// the nearest anchor decides. NOTES.md says where the anchors come from.
import { COUNTRIES, EAST, FINE, NORTH, ZONES } from "../work/data.ts"
import { BASE, LAT_STEP, digit, key, onSphere } from "./format.ts"

type Answer = { kind?: string; region?: string | null; country?: string | null; lat: number; lng: number }
type Country = { zones: string[]; regions: Map<number, number[]>; anchors: Float64Array }

const FLOOR_OF_THE_SEA = -78.7 // no open water is further south, so nothing there is at sea
const LAST_COAST = 84 // no land is further north
const COASTAL_KM = 22.2 // 12 nautical miles: a country's time holds in its own waters

const countries = new Map<string, Country>()
let next = 0, north = 0
for (const line of COUNTRIES.split("\n")) {
  const [names, frame, ...groups] = line.split("\t")
  const [code, ...zones] = names.split(" ")
  const [west, step, count] = (frame ?? "").split(" ").map(Number)
  const anchors = new Float64Array(4 * (count || 0)) // x, y, z, zone
  let lat = -90
  for (let i = 0; i < anchors.length; i += 4, next++) {
    let up = digit(NORTH, north++)
    for (; up === BASE - 1; up = digit(NORTH, north++)) lat += up * LAT_STEP
    lat += up * LAT_STEP
    anchors.set(onSphere(lat, west + (digit(EAST, next) * BASE + digit(FINE, next)) * step), i)
    anchors[i + 3] = digit(ZONES, next)
  }
  const regions = new Map<number, number[]>()
  for (const group of groups) {
    const [has, names] = group.split(" ")
    const allowed = Array.from(has, (_, i) => digit(has, i))
    for (let i = 0; i < names.length; i += 3) regions.set((digit(names, i) * BASE + digit(names, i + 1)) * BASE + digit(names, i + 2), allowed)
  }
  countries.set(code, { zones, regions, anchors })
}

/** Ships keep the time of their longitude. The signs in these names are the wrong way round on purpose. */
function atSea(lng: number) {
  const hours = Math.round(lng / 15)
  return hours ? `Etc/GMT${hours < 0 ? "+" : "-"}${Math.abs(hours)}` : "Etc/GMT"
}

function nearest({ anchors }: Country, lat: number, lng: number, allowed?: number[]) {
  const [x, y, z] = onSphere(lat, lng)
  let best = -1, least = Infinity
  for (let i = 0; i < anchors.length; i += 4) {
    const far = (anchors[i] - x) ** 2 + (anchors[i + 1] - y) ** 2 + (anchors[i + 2] - z) ** 2
    if (far < least && (!allowed || allowed.includes(anchors[i + 3]))) [best, least] = [anchors[i + 3], far]
  }
  return best
}

function onLand(lat: number, lng: number, { country, region }: { country?: string | null; region?: string | null }) {
  const found = countries.get(country ?? "")
  if (!found) return null
  if (found.zones.length === 1) return found.zones[0]
  const allowed = region ? found.regions.get(key(region)) : undefined
  return found.zones[allowed?.length === 1 ? allowed[0] : nearest(found, lat, lng, allowed)]
}

/** The zone of a forward answer. A whole country or region gets the zone most of its people live in. */
export function zoneOfTown(answer: Answer): string {
  const found = countries.get(answer.country ?? "")
  if (found && answer.kind === "country") return found.zones[0]
  const most = answer.kind === "region" && answer.region ? found?.regions.get(key(answer.region))?.[0] : undefined
  return most === undefined ? (onLand(answer.lat, answer.lng, answer) ?? atSea(answer.lng)) : found!.zones[most]
}

/**
 * The zone of a point, given what reverse() said about it. With `reverse` itself, a point that has no answer takes the zone of
 * the coast within 12 nautical miles, and only beyond that the zone of its longitude.
 */
export function zoneOfPoint(lat: number, lng: number, answer: Pick<Answer, "country" | "region"> | null, reverse?: (lat: number, lng: number) => Pick<Answer, "country" | "region"> | null): string {
  if (answer) return onLand(lat, lng, answer) ?? atSea(lng)
  if (lat < FLOOR_OF_THE_SEA) return onLand(lat, lng, { country: "AQ" })!
  if (reverse && lat < LAST_COAST) for (const km of [COASTAL_KM / 4, COASTAL_KM / 2, COASTAL_KM]) for (let turn = 0; turn < 8; turn++) {
    const angle = (turn * Math.PI) / 4, up = (km / 111.2) * Math.cos(angle), round = ((km / 111.2) * Math.sin(angle)) / Math.cos((lat * Math.PI) / 180)
    const coast = reverse(lat + up, ((lng + round + 540) % 360) - 180)
    if (coast) return onLand(lat, lng, coast) ?? atSea(lng)
  }
  return atSea(lng)
}
