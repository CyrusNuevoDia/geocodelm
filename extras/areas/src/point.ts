export type Point = { lat: number; lng: number }
type Part = { value: number; mark: string; decimals: number; signed: boolean }
type Side = { axis: "lat" | "lng" | ""; before: string; after: string; parts: Part[] }

const PAIR = /([+-]?\d{1,3}(?:\.\d+)?)\s*[,~/\s]\s*([+-]?\d{1,3}(?:\.\d+)?)(?![\d.])/
/** Where map links keep a position, best first: the pin, the search, then the middle of the view. */
const LINKS = [
  /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
  /[?&#]m?lat(?:itude)?=(-?[\d.]+)&m?(?:lng|lon|long|longitude)=(-?[\d.]+)/i,
  new RegExp(`[?&#](?:q|query|ll|sll|center|destination|daddr|cp|point|loc)=(?:loc:)?${PAIR.source}`, "i"),
  /#map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/,
  new RegExp(`/(?:place|search)/${PAIR.source}`),
  new RegExp(`@${PAIR.source}`),
  new RegExp(`^geo:${PAIR.source}`, "i"),
]

const onEarth = (lat: number, lng: number): Point | null => (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null)

function fromLink(link: string) {
  let text = link
  try {
    text = decodeURIComponent(link.replaceAll("+", " "))
  } catch {} // a stray % isn't an escape
  const typed = /\/(?:place|search)\/([^/@]*\d[^/@]*)/.exec(text)
  for (const pattern of LINKS) {
    const found = pattern.exec(text)
    if (found) return onEarth(+found[1], +found[2])
  }
  return typed && fromText(typed[1])
}

// Letters count only when they stand alone, so that "SW4 5BN" isn't south-west of anything.
const TOKEN = /\s*(?:([+-]?)(\d+(?:\.(\d+))?)(?![\d.])|(°|deg(?:rees)?(?![a-z]))|(''|"|sec(?:onds)?(?![a-z]))|('|min(?:utes)?(?![a-z]))|(?<![a-z])(lat(?:itude)?|lng|lon(?:g(?:itude)?)?)(?![a-z])"?\s*[:=]?|(?<![a-z])(north|south|east|west|[nsew])(?![a-z])|([,;/|&]))\s*/iy

function fromText(text: string) {
  let plain = text.trim().replace(/^(?:gps|coord\w*|position|location|point)\b\s*[:=]?\s*/i, "").replace(/^[([{<]+|[)\]}>.;,]+$/g, "")
  // With no point in sight, a comma between digits may be the decimal sign: 49,5169; 13,6169.
  const comma = !plain.includes(".") && plain.match(/\d,\d/g)?.length === 2
  if (comma) plain = plain.replace(/(\d),(?=\d)/g, "$1.")
  const sides: Side[] = []
  let side: Side | undefined
  let split = ""
  const begin = () => sides.push((side = { axis: "", before: "", after: "", parts: [] }))
  TOKEN.lastIndex = 0
  for (let at = 0; at < plain.length; at = TOKEN.lastIndex) {
    const [all, sign, digits, fraction, degree, second, minute, label, compass, mark] = TOKEN.exec(plain) ?? []
    if (all === undefined) return null
    const last = side?.parts.at(-1)
    if (digits) {
      // A new number starts the other coordinate once this one can't go on.
      if (!side || side.after || (last && (sign || last.decimals || last.mark === "\"" || (last.mark && /^\s*°/.test(plain.slice(TOKEN.lastIndex)))))) begin()
      side!.parts.push({ value: +`${sign}${digits}`, mark: "", decimals: fraction?.length ?? 0, signed: !!sign })
    } else if (degree || minute || second) {
      if (!last || last.mark) return null
      last.mark = degree ? "°" : minute ? "'" : "\""
    } else if (label) {
      if (!side || last) begin()
      side!.axis = /^lat/i.test(label) ? "lat" : "lng"
    } else if (compass) {
      const letter = compass[0].toUpperCase()
      if (last && !side!.before && !side!.after) side!.after = letter
      else begin(), (side!.before = letter)
    } else {
      if (!last || split) return null
      split = mark!
      side = undefined
    }
  }
  if (sides.length !== 2) return null

  const values: number[] = []
  for (const s of sides) {
    const letter = s.before || s.after
    const [first, ...rest] = s.parts
    if (!first || (s.before && s.after) || s.parts.length > 3 || (letter && first.signed)) return null
    // Only the last part may have decimals, and the marks have to come in order.
    if (s.parts.slice(0, -1).some((p) => p.decimals) || rest.some((p) => p.signed || p.value >= 60)) return null
    if (s.parts.some((p, i) => p.mark && p.mark !== "°'\""[i])) return null
    const axis = letter && ("NS".includes(letter) ? "lat" : "lng")
    if (s.axis && axis && s.axis !== axis) return null
    s.axis ||= axis as Side["axis"]
    const size = Math.abs(first.value) + (rest[0]?.value ?? 0) / 60 + (rest[1]?.value ?? 0) / 3600
    values.push("SW".includes(letter || "-") || Object.is(first.value, -0) || first.value < 0 ? -size : size)
  }
  const [a, b] = sides
  if (a.axis && a.axis === b.axis) return null
  // Bare numbers could be anything. They need two decimals after a comma, and three otherwise.
  const said = sides.every((s) => s.axis)
  const marked = sides.every((s) => s.parts[0].mark)
  const decimals = Math.min(...sides.map((s) => s.parts.at(-1)!.decimals))
  if (said ? !(marked || decimals || sides.every((s) => s.parts.length > 1)) && !/lat/i.test(plain) : !marked && decimals < (split === "," && !comma ? 2 : 3)) return null
  if (a.axis === "lng" || b.axis === "lat") return onEarth(values[1], values[0])
  // Longitude first, as in GeoJSON, can only be told apart when it's past 90.
  return onEarth(values[0], values[1]) ?? (said || decimals < 3 ? null : onEarth(values[1], values[0]))
}

/** Reads a position typed or pasted as text: decimals, degrees with minutes and seconds, geo: and map links. Anything else is null. */
export function parsePoint(text: string): Point | null {
  // The signs come first, because NFKC makes a letter o of the º that stands in for a degree sign, and a space of some primes.
  const plain = text.trim().replace(/[º˚]/g, "°").replace(/[−‐‑‒–—﹣]/g, "-").replace(/[′’‘ʹ´`]/g, "'").replace(/[″”“„ʺ]/g, "\"").replace(/٫/g, ".").normalize("NFKC")
    .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15)).replace(/["'](lat|lng|lon|latitude|longitude)["']/gi, "$1")
  if (/^geo:|^(?:https?:\/\/|www\.|maps\.)/i.test(plain)) return fromLink(plain)
  return /\d/.test(plain) ? fromText(plain) : null
}

const UNITS = /(?<!\p{L})(?:v|ver|version|usd|eur|gbp|chf|rs|kr|[mck]?m|k?g|x|am|pm|no|nr|tel|ext|h|min|sec|s)(?!\p{L})/giu
/** Phone numbers, dates, prices, sizes, versions: text that is all numbers and can't be a place. Bare digits that might be a postcode don't count. */
export function isOnlyNumbers(text: string) {
  const plain = text.trim()
  return /\d/.test(plain) && !/^(?:\d{4,7}|\d{5}-\d{3,4}|\d{3}-\d{4}|\d{2}-\d{3}|\d{3} \d{2,3})$/.test(plain) && !/\p{L}/u.test(plain.replace(UNITS, ""))
}
