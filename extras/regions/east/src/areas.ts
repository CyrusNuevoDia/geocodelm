import type { Area } from "./data.ts"
import type { Answer } from "./index.ts"

const RADIANS = Math.PI / 180
export function kilometres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(((a.lat + b.lat) / 2) * RADIANS)) * 111.2
}

export const isWithin = (area: Area, above: Area) => {
  for (let a = area.parent; a; a = a.parent) if (a === above) return true
  // Townships are listed under the prefecture, because GeoNames doesn't say which county they're in.
  if (area.level === 4 && above.level === 3) return area.parent === above.parent && kilometres(area, above) < 80
  return above.level === 0 && above.country === "CN" && ["HK", "MO", "TW"].includes(area.country)
}

const regionOf = (area: Area): Area => (area.level > 1 && area.parent?.level ? regionOf(area.parent) : area)
const TYPES: [RegExp, string][] = [[/自治县$/, " County"], [/[县縣]$/, " County"], [/[区區]$/, " District"], [/旗$/, " Banner"], [/自治州$|地区$/, " Prefecture"], [/盟$/, " League"]]

function nameOf(area: Area) {
  if (area.level < 2) return area.latin
  if (area.country === "JP") return area.latin + (area.local.endsWith("区") ? "-ku" : area.local.endsWith("郡") ? "-gun" : "")
  return area.latin + (area.level < 4 ? TYPES.find(([ending]) => ending.test(area.local))?.[1] ?? "" : "")
}

/** How likely someone means this one of several namesakes: people live there, or in the city around it. */
export const pull = (area: Area) => 2 ** ((area.weight + (area.parent?.weight ?? 0)) / 4)

/** Answers for namesakes, which share the confidence. */
export function answersFor(areas: Area[], confidence: number, start: number, end: number): Answer[] {
  const total = areas.reduce((sum, a) => sum + pull(a), 0)
  return areas.map((area): Answer => {
    const region = regionOf(area)
    return {
      name: nameOf(area), region: region.level === 1 ? region.latin : area.level ? "" : area.latin, country: area.country,
      lat: +area.lat.toFixed(3), lng: +area.lng.toFixed(3), kind: area.level === 1 ? "region" : "town",
      confidence: +((confidence * pull(area)) / total).toFixed(3), start, end,
    }
  }).sort((a, b) => b.confidence - a.confidence).slice(0, 8)
}
