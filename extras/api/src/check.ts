// What callers may pass. Everything behind this trusts its input.
export type Clue = { near?: { lat: number; lng: number }; country?: string }

export function checkPoint(lat: unknown, lng: unknown, name = "") {
  for (const [value, most, key] of [[lat, 90, "lat"], [lng, 180, "lng"]] as const) {
    if (typeof value !== "number" || Number.isNaN(value)) throw new TypeError(`${name}${key} must be a number, got ${typeof value === "string" ? JSON.stringify(value) : value}`)
    if (Math.abs(value) > most) throw new RangeError(`${name}${key} must be between -${most} and ${most}, got ${value}`)
  }
}

export function checkText(text: unknown): string {
  if (typeof text !== "string") throw new TypeError(`text must be a string, got ${text === null ? "null" : typeof text}`)
  // Half an emoji would throw in some readers further in. This keeps every position in the text.
  return text.toWellFormed()
}

export function checkClue({ near, country }: Clue = {}): Clue {
  if (near != null) {
    if (typeof near !== "object") throw new TypeError("near must be { lat, lng }")
    checkPoint(near.lat, near.lng, "near.")
  }
  if (country != null && !(typeof country === "string" && /^[a-z]{2}$/i.test(country))) throw new RangeError(`country must be a two-letter code such as "FR", got ${JSON.stringify(country)}`)
  const code = country?.toUpperCase()
  return { ...(near && { near: { lat: near.lat, lng: near.lng } }), ...(code && { country: code === "UK" ? "GB" : code }) }
}

export function checkLimit(limit: unknown = 5): number {
  if (!Number.isInteger(limit) || (limit as number) < 1) throw new RangeError(`limit must be a whole number from 1, got ${limit}`)
  return limit as number
}
