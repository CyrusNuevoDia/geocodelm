// The tz project's own list of zones, as Debian installs it.
import { readFileSync } from "node:fs"
import { rules } from "../test/rows.ts"

const degrees = (s: string) => {
  const [, sign, digits] = /^([+-])(\d+)$/.exec(s)!
  const wide = digits.length % 2 // longitudes have three digits of degrees
  const [d, m, sec] = [digits.slice(0, 2 + wide), digits.slice(2 + wide, 4 + wide), digits.slice(4 + wide) || "0"].map(Number)
  return (sign === "-" ? -1 : 1) * (d + m / 60 + sec / 3600)
}

/** "Durango; Coahuila, Nuevo Leon, Tamaulipas (most areas)" names one whole region, "Catamarca (CT), Chubut (CH)" two. */
const whole = (about: string) => about.replace(/ \([A-Z]{2}(, [A-Z]{2})*\)/g, "").split(/;/).filter((part) => !part.includes("(")).flatMap((part) => part.split(","))
  .map((name) => name.replace(/^.* - /, "").replace(/\b(region of|region)\b/i, "").trim()).filter(Boolean)

/** regions: those the tz project says lie in the zone whole, as it spells them. */
export type Zone = { country: string; zone: string; lat: number; lng: number; regions?: string[] }
// All of China has one legal time, Beijing's. Xinjiang's own, two hours behind, is a custom. The tz project lists both, and GeoNames
// is split: Ürümqi has the one, Kashgar and Korla the other. Empty this set to follow the custom.
const UNOFFICIAL = new Set(["Asia/Urumqi"])
/** Every zone of every country, with the coordinates of the place it's named after. */
export const listed: Zone[] = readFileSync("/usr/share/zoneinfo/zone.tab", "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((line) => {
  const [country, at, zone, about = ""] = line.split("\t")
  const [, lat, lng] = /^([+-]\d+)([+-]\d+)$/.exec(at)!
  if (!rules(zone)) throw Error(`Node doesn't know ${zone}`)
  return { country, zone, lat: degrees(lat), lng: degrees(lng), regions: whole(about) }
}).filter((z) => !UNOFFICIAL.has(z.zone))
// zone.tab describes this zone as "New Zealand time - McMurdo, South Pole", with the coordinates of McMurdo only.
listed.push({ country: "AQ", zone: "Antarctica/McMurdo", lat: -90, lng: 0 })
