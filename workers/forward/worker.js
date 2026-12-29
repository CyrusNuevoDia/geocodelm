import { create } from "./dist/index.js"
import model from "./dist/model.bin"
import { timezoneOf } from "./timezone.js"

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
}
const json = (value, status = 200) => Response.json(value, { status, headers: cors })
const invalid = (error) => json({ error }, 400)
const MAX_BODY_BYTES = 1024 * 1024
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

const validThreshold = (value) => typeof value === "number" && value >= 0 && value <= 1
const thresholdError = "minConfidence must be a number between 0 and 1"

let geo
function geocode(query, minConfidence) {
  if (!query) return null
  geo ??= create({ "model.bin": model })
  const hit = geo.forward(query)
  if (!hit || hit.confidence < minConfidence) return null
  return { ...hit, timezone: timezoneOf(hit.country, hit.lat, hit.lng, hit.region) }
}

export default {
  async fetch(request) {
    const { method } = request
    if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
    const { pathname, searchParams } = new URL(request.url)
    if (!["/", "/geocode", "/health", "/batch"].includes(pathname)) return json({ error: "Not found" }, 404)
    const allowed = pathname === "/batch" ? "POST" : "GET"
    if (method !== allowed) {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers: { ...cors, Allow: allowed + ", OPTIONS" } })
    }
    if (pathname === "/health") {
      return json({ ok: true, service: "geocodelm-forward", model: "cf-pro-9mb", timezone: true })
    }
    if (pathname === "/batch") {
      const body = await readBatch(request).catch(() => null)
      if (body instanceof Response) return body
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalid("Expected a JSON object")
      const { queries, minConfidence = 0.2 } = body
      if (!validThreshold(minConfidence)) return invalid(thresholdError)
      if (!Array.isArray(queries) || !queries.length || queries.length > 1000) {
        return invalid("Expected 1–1000 queries")
      }
      if (queries.some(q => typeof q !== "string" || q.length > 512)) {
        return invalid("Each query must be a string of at most 512 characters")
      }
      return json({ results: queries.map(q => geocode(q.trim(), minConfidence)) })
    }

    const q = searchParams.get("q")?.trim()
    if (!q || q.length > 512) return invalid("Expected 1–512 characters in q")
    const threshold = searchParams.get("minConfidence")?.trim() ?? "0.2"
    const minConfidence = Number(threshold)
    if (!threshold || !validThreshold(minConfidence)) return invalid(thresholdError)
    return json(geocode(q, minConfidence))
  },
}
