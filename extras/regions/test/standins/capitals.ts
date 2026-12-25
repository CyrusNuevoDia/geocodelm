// Always answers with the capital of the search's own country. Shows how much a package gets for reading the country alone.
import { rows } from "../rows.ts"

const CAPITALS: Record<string, [number, number]> = {
  CN: [39.9075, 116.3972], HK: [22.2783, 114.1747], MO: [22.2006, 113.5461], TW: [25.0478, 121.5319], JP: [35.6895, 139.6917], AU: [-35.2835, 149.1281],
  CA: [45.4112, -75.6981], MX: [19.4285, -99.1277], BR: [-15.7797, -47.9297], AR: [-34.6132, -58.3772], CO: [4.6097, -74.0817], PE: [-12.0432, -77.0282],
  CL: [-33.4569, -70.6483], DE: [52.5244, 13.4105], FR: [48.8534, 2.3488], ES: [40.4165, -3.7026], IT: [41.8919, 12.5113], GB: [51.5085, -0.1257],
}

export async function open() {
  const answers = new Map(rows.map((r) => [r.query, CAPITALS[r.country] && { lat: CAPITALS[r.country][0], lng: CAPITALS[r.country][1] }]))
  return { geocode: (text: string) => answers.get(text) ?? null }
}
