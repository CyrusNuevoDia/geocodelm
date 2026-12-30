import { connectReverse, create } from "./index.js"
import wasm from "./map.wasm"
import map from "./map.bin"
import names from "./names.bin"

const tier = "5mb"
const geo = connectReverse(async () => {
  const reader = await create({ "map.wasm": wasm, "map.bin": map, "names.bin": names })
  // Both data modules have been copied into the instance's linear memory.
  map.transfer?.(0)
  names.transfer?.(0)
  return reader
})

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
}
const json = (value, status = 200) => Response.json(value, { status, headers: cors })
const invalid = (error) => json({ error }, 400)
const MAX_BODY_BYTES = 2 * 1024 * 1024
const tooLarge = () => json({ error: "Request body too large" }, 413)

async function readBatch(request) {
  if (!request.body) return null
  // Read up to the byte limit even for fixed-length uploads. Closing the
  // socket while the client is still writing can mask the 413 with EPIPE.
  const decoder = new TextDecoder()
  let bytes = 0, text = ""
  for await (const chunk of request.body) {
    bytes += chunk.byteLength
    if (bytes > MAX_BODY_BYTES) return tooLarge()
    text += decoder.decode(chunk, { stream: true })
  }
  return JSON.parse(text + decoder.decode())
}

const coordinateError = "Expected lat in [-90, 90] and lng in [-180, 180]"
const valid = (lat, lng) => Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180

async function batch(request) {
  const body = await readBatch(request).catch(() => null)
  if (body instanceof Response) return body
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("Expected a JSON object")
  const { points, lats, lngs, language } = body
  if (language !== undefined && typeof language !== "string") return invalid("language must be a string")
  const rows = Array.isArray(points) && lats === undefined && lngs === undefined
  const columns = points === undefined && Array.isArray(lats) && Array.isArray(lngs) && lats.length === lngs.length
  if (!rows && !columns) return invalid("Expected points or equal-length lats and lngs arrays")
  const count = rows ? points.length : lats.length
  if (!count || count > 10000) return invalid("Expected 1–10000 points")

  const coords = { lats: new Float64Array(count), lngs: new Float64Array(count) }
  for (let i = 0; i < count; i++) {
    const lat = rows ? points[i]?.lat : lats[i]
    const lng = rows ? points[i]?.lng : lngs[i]
    if (!valid(lat, lng)) return invalid(coordinateError + " at index " + i)
    coords.lats[i] = lat
    coords.lngs[i] = lng
  }
  return json({ results: await geo.reverseGeocodeBatch(coords, { language }) })
}

export default {
  async fetch(request) {
    const { method } = request
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    const { pathname, searchParams } = new URL(request.url)
    if (!["/", "/reverse", "/health", "/batch"].includes(pathname)) return json({ error: "Not found" }, 404)
    const allowed = pathname === "/batch" ? "POST" : "GET"
    if (method !== allowed) {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers: { ...cors, Allow: allowed + ", OPTIONS" } })
    }
    if (pathname === "/health") return json({ ok: true, service: "geocodelm-reverse", tier, timezone: true })
    if (pathname === "/batch") return batch(request)

    const lat = Number(searchParams.get("lat")?.trim() || NaN)
    const lng = Number(searchParams.get("lng")?.trim() || NaN)
    if (!valid(lat, lng)) return invalid(coordinateError)
    return json(await geo.reverseGeocode(lat, lng, { language: searchParams.get("lang") ?? undefined }))
  },
}
