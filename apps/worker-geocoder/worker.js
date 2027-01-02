import { geocode } from "@geocodelm/forward"
import { reverseGeocode } from "@geocodelm/reverse"

const invalid = error => Response.json({ error }, { status: 400 })

export default {
  async fetch(request) {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } })
    const { pathname, searchParams } = new URL(request.url)
    if (pathname === "/geocode") {
      const query = searchParams.get("q")?.trim()
      if (!query || query.length > 300) return invalid("Expected 1–300 characters in q")
      return Response.json(await geocode(query))
    }
    if (pathname === "/reverse") {
      const lat = searchParams.get("lat")?.trim(), lng = searchParams.get("lng")?.trim()
      if (!lat || !lng || !(Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180)) {
        return invalid("Expected lat and lng in degrees")
      }
      return Response.json(await reverseGeocode(Number(lat), Number(lng)))
    }
    return new Response(null, { status: 404 })
  },
}
