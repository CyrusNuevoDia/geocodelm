// The rows with numbers in them, alone and fast, and some of my own that the test doesn't have.
import { readFileSync } from "node:fs"
import { distanceKm } from "../../../bench/places.ts"
import { isOnlyNumbers, parsePoint } from "../src/point.ts"
const rows = readFileSync("data/areas-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
for (const [kind, rs] of Map.groupBy(rows, (r: any) => r.kind)) {
  const wrong = rs.filter((r: any) => {
    const p = parsePoint(r.query)
    if (r.allow === "null") return p !== null || !isOnlyNumbers(r.query)
    if (!/^coord/.test(r.kind)) return p !== null || isOnlyNumbers(r.query)
    return !p || distanceKm(p.lat, p.lng, r.fair[0].lat, r.fair[0].lng) > 0.05
  })
  if (wrong.length || r0(rs)) console.log(kind, `${rs.length - wrong.length}/${rs.length}`, wrong.slice(0, 12).map((r: any) => `${r.notation}: ${r.query} -> ${JSON.stringify(parsePoint(r.query))}`).join("\n   "))
}
function r0(rs: any[]) { return rs[0].notation }
const POINTS = ["GPS: 48.8566, 2.3522", "48.8566,2.3522.", "[2.3522, 48.8566]", "[-122.4194, 37.7749]", "{\"lat\": 48.8566, \"lng\": 2.3522}", "latitude=48.8566&longitude=2.3522", "48°51′N 2°21′E", "48° N, 2° E", "48.8566 north, 2.3522 east", "N 48 51.396 E 002 21.132", "48º51'24\"N, 2º21'08\"E", "-0.5000, -0.1276", "0°30'0\"S 0°7'39\"W", "https://www.google.com/maps/place/48%C2%B051'24.0%22N+2%C2%B021'07.9%22E/@48.8566,2.3522,17z", "https://www.openstreetmap.org/?mlat=48.8566&mlon=2.3522#map=12/48.8/2.3", "https://www.bing.com/maps?cp=48.8566~2.3522&lvl=12", "https://waze.com/ul?ll=48.8566,2.3522&navigate=yes", "https://www.google.com/maps/dir/?api=1&destination=48.8566,2.3522", "geo:48.8566,2.3522,35", "٤٨٫٨٥٦٦, ٢٫٣٥٢٢", "48.8566 / 2.3522", "Lat 48.8566 Long 2.3522", "48.8566° 2.3522°", "48.8566n 2.3522e", "+48.8566, +2.3522"]
const NOT = ["10, 20", "12,50", "3.5, 4.5", "12.50 13.70", "12,50 13,70", "N1 9GU", "E1 6AN", "W1 4N", "S4S 4W2", "N1E 2W3", "1,234.56", "1.234,56", "12,345,678", "192.168.1.1", "48.8566", "Route 66", "Highway 101 N", "1600 Pennsylvania Ave", "9.99, 19.99 EUR", "1-800-555-0199", "2024-12-24 10:15", "24/12/2024, 10:15", "5'11\"", "6' 2\"", "42° N", "98.6°", "20°, 25°C", "3 x 4.555 m", "10:15, 11:15", "", "north 5", "lat", "91.2345, 200.1234", "https://example.com/a?b=1", "https://example.com/48.8566", "12 E 45th St", "W 34th St", "100 N Main St", "0800 123 456", "S 5, W 6", "1.2.3, 4.5.6"]
console.log("should be points, but aren't:", POINTS.filter((t) => !parsePoint(t)))
console.log("points:", POINTS.map((t) => { const p = parsePoint(t); return p && `${p.lat.toFixed(4)},${p.lng.toFixed(4)}` }).join("  "))
console.log("shouldn't be points, but are:", NOT.filter((t) => parsePoint(t)).map((t) => `${t} ${JSON.stringify(parsePoint(t))}`))
