// Coordinates as people type and paste them, and number strings that look like them.
const pad = (n: number, size = 2) => String(n).padStart(size, "0")
const ns = (lat: number) => (lat < 0 ? "S" : "N")
const ew = (lng: number) => (lng < 0 ? "W" : "E")
const dec = (v: number, digits: number) => v.toFixed(digits)
const abs = (v: number, digits: number) => Math.abs(v).toFixed(digits)
const comma = (s: string) => s.replace(".", ",")

// Positions are rounded to what the notation can write, so the text as typed is exactly the truth.
const toSecond = (v: number) => Math.round(v * 3600) / 3600
const toMinute = (v: number) => Math.round(v * 60000) / 60000
const dms = (v: number) => {
  const all = Math.round(Math.abs(v) * 3600)
  return [Math.floor(all / 3600), Math.floor(all / 60) % 60, all % 60]
}
const minutes = (v: number) => {
  const all = Math.round(Math.abs(v) * 60000)
  return `${Math.floor(all / 60000)}° ${dec((all % 60000) / 1000, 3)}'`
}

type Notation = { kind: string; name: string; round: (v: number) => number; write: (lat: number, lng: number) => string }
const decimal = (kind: string, name: string, digits: number, write: Notation["write"]): Notation => ({ kind, name, round: (v) => +v.toFixed(digits), write })
const seconds = (name: string, write: (a: number[], b: number[], n: string, e: string) => string): Notation => ({
  kind: "degrees, minutes, seconds", name, round: toSecond, write: (lat, lng) => write(dms(lat), dms(lng), ns(lat), ew(lng)),
})
const PLAIN = "decimal", LETTERS = "decimal with N, S, E, W", COMMA = "comma as decimal sign", GEO = "geo: link", GOOGLE = "Google Maps link", OTHER = "other map link"

export const notations: Notation[] = [
  decimal(PLAIN, "a, b", 4, (a, b) => `${dec(a, 4)}, ${dec(b, 4)}`),
  decimal(PLAIN, "a, b with 6 digits", 6, (a, b) => `${dec(a, 6)}, ${dec(b, 6)}`),
  decimal(PLAIN, "a, b with 2 digits", 2, (a, b) => `${dec(a, 2)}, ${dec(b, 2)}`),
  decimal(PLAIN, "a,b", 5, (a, b) => `${dec(a, 5)},${dec(b, 5)}`),
  decimal(PLAIN, "a b", 4, (a, b) => `${dec(a, 4)} ${dec(b, 4)}`),
  decimal(PLAIN, "(a, b)", 5, (a, b) => `(${dec(a, 5)}, ${dec(b, 5)})`),
  decimal(PLAIN, "a; b", 4, (a, b) => `${dec(a, 4)}; ${dec(b, 4)}`),
  decimal(PLAIN, "true minus sign", 4, (a, b) => `${dec(a, 4)}, ${dec(b, 4)}`.replaceAll("-", "\u2212")),
  decimal(PLAIN, "lat: a, lng: b", 5, (a, b) => `lat: ${dec(a, 5)}, lng: ${dec(b, 5)}`),
  decimal(PLAIN, "a°, b°", 4, (a, b) => `${dec(a, 4)}°, ${dec(b, 4)}°`),

  decimal(LETTERS, "a° N, b° E", 4, (a, b) => `${abs(a, 4)}° ${ns(a)}, ${abs(b, 4)}° ${ew(b)}`),
  decimal(LETTERS, "a°N b°E", 4, (a, b) => `${abs(a, 4)}°${ns(a)} ${abs(b, 4)}°${ew(b)}`),
  decimal(LETTERS, "aN bE", 4, (a, b) => `${abs(a, 4)}${ns(a)} ${abs(b, 4)}${ew(b)}`),
  decimal(LETTERS, "N a, E b", 5, (a, b) => `${ns(a)} ${abs(a, 5)}, ${ew(b)} ${abs(b, 5)}`),
  decimal(LETTERS, "Na Eb", 5, (a, b) => `${ns(a)}${abs(a, 5)} ${ew(b)}${abs(b, 5)}`),
  decimal(LETTERS, "E b, N a", 4, (a, b) => `${ew(b)} ${abs(b, 4)}, ${ns(a)} ${abs(a, 4)}`),

  decimal(COMMA, "a; b", 4, (a, b) => `${comma(dec(a, 4))}; ${comma(dec(b, 4))}`),
  decimal(COMMA, "a b", 4, (a, b) => `${comma(dec(a, 4))} ${comma(dec(b, 4))}`),
  // Four numbers between commas, but with this many digits only one reading is a position.
  decimal(COMMA, "a, b", 5, (a, b) => `${comma(dec(a, 5))}, ${comma(dec(b, 5))}`),
  decimal(COMMA, "a° N, b° E", 4, (a, b) => `${comma(abs(a, 4))}° ${ns(a)}, ${comma(abs(b, 4))}° ${ew(b)}`),

  seconds(`d°m's"N d°m's"E`, (a, b, n, e) => `${a[0]}°${pad(a[1])}'${pad(a[2])}"${n} ${b[0]}°${pad(b[1])}'${pad(b[2])}"${e}`),
  seconds("d° m′ s″ N, d° m′ s″ E", (a, b, n, e) => `${a[0]}° ${a[1]}′ ${a[2]}″ ${n}, ${b[0]}° ${b[1]}′ ${b[2]}″ ${e}`),
  seconds("d m s N d m s E", (a, b, n, e) => `${a.map((v) => pad(v)).join(" ")} ${n} ${b.map((v) => pad(v)).join(" ")} ${e}`),
  seconds(`N d° m' s", E d° m' s"`, (a, b, n, e) => `${n} ${a[0]}° ${a[1]}' ${a[2]}", ${e} ${b[0]}° ${b[1]}' ${b[2]}"`),
  seconds("d°m’s”N, d°m’s”E", (a, b, n, e) => `${a[0]}°${a[1]}’${a[2]}”${n}, ${b[0]}°${b[1]}’${b[2]}”${e}`),
  { kind: "degrees, minutes, seconds", name: "d° m.mmm' N, d° m.mmm' E", round: toMinute, write: (a, b) => `${minutes(a)} ${ns(a)}, ${minutes(b)} ${ew(b)}` },

  decimal(GEO, "geo:a,b", 5, (a, b) => `geo:${dec(a, 5)},${dec(b, 5)}`),
  decimal(GEO, "geo:a,b?z=", 5, (a, b) => `geo:${dec(a, 5)},${dec(b, 5)}?z=14`),
  decimal(GEO, "geo:a,b;u=", 5, (a, b) => `geo:${dec(a, 5)},${dec(b, 5)};u=35`),
  decimal(GEO, "geo:0,0?q=a,b", 5, (a, b) => `geo:0,0?q=${dec(a, 5)},${dec(b, 5)}`),

  decimal(GOOGLE, "/maps/@a,b,z", 6, (a, b) => `https://www.google.com/maps/@${dec(a, 6)},${dec(b, 6)},15z`),
  decimal(GOOGLE, "?q=a,b", 5, (a, b) => `https://maps.google.com/?q=${dec(a, 5)},${dec(b, 5)}`),
  decimal(GOOGLE, "search query=a%2Cb", 5, (a, b) => `https://www.google.com/maps/search/?api=1&query=${dec(a, 5)}%2C${dec(b, 5)}`),
  // The pin (!3d, !4d) is the place. The view after the @ is 220 m away, which is outside the tolerance.
  decimal(GOOGLE, "/maps/place with a pin", 6, (a, b) => `https://www.google.com/maps/place/Somewhere/@${dec(a + 0.002, 6)},${dec(b, 6)},17z/data=!3m1!4b1!4m6!3m5!1s0x47e6:0x8dd!8m2!3d${dec(a, 6)}!4d${dec(b, 6)}`),

  decimal(OTHER, "Apple ?ll=a,b", 5, (a, b) => `https://maps.apple.com/?ll=${dec(a, 5)},${dec(b, 5)}`),
  decimal(OTHER, "OpenStreetMap #map=z/a/b", 5, (a, b) => `https://www.openstreetmap.org/#map=15/${dec(a, 5)}/${dec(b, 5)}`),
]

/** Gives a whole number from 0 to n - 1. */
export type Pick = (n: number) => number
const some = (pick: Pick, n: number) => Array.from({ length: n }, () => pick(10)).join("")
const letter = (pick: Pick) => "ABCEGHJLMN"[pick(10)]

/** Number strings with no place and no position in them. */
export const nothing: Record<string, (p: Pick) => string> = {
  "US phone": (p) => `(${200 + p(700)}) 555-${some(p, 4)}`,
  "international phone": (p) => `+${["1", "33", "44", "49", "81"][p(5)]} ${10 + p(89)} ${some(p, 4)} ${some(p, 4)}`,
  "French phone": (p) => `0${1 + p(9)} ${some(p, 2)} ${some(p, 2)} ${some(p, 2)} ${some(p, 2)}`,
  "dotted phone": (p) => `${200 + p(700)}.555.${some(p, 4)}`,
  "German date": (p) => `${pad(1 + p(28))}.${pad(1 + p(12))}.${1990 + p(40)}`,
  "ISO date": (p) => `${1990 + p(40)}-${pad(1 + p(12))}-${pad(1 + p(28))}`,
  "slashed date": (p) => `${1 + p(12)}/${1 + p(28)}/${1990 + p(40)}`,
  "date and time": (p) => `${1990 + p(40)}-${pad(1 + p(12))}-${pad(1 + p(28))} ${pad(p(24))}:${pad(p(60))}`,
  "time range": (p) => `${pad(p(12))}:${pad(p(60))} - ${12 + p(12)}:${pad(p(60))}`,
  "dollar price": (p) => `$${1 + p(89)}.${some(p, 2)}`,
  "euro price": (p) => `${1 + p(89)},${some(p, 2)} €`,
  "two prices": (p) => `$${1 + p(89)}.${some(p, 2)}, $${1 + p(89)}.${some(p, 2)}`,
  "price with thousands": (p) => `€${1 + p(89)},${100 + p(900)}.${some(p, 2)}`,
  version: (p) => `v${p(20)}.${p(30)}.${p(20)}`,
  "bare version": (p) => `${1 + p(20)}.${p(30)}.${p(20)}`,
  "IP address": (p) => `${1 + p(220)}.${p(256)}.${p(256)}.${p(256)}`,
  size: (p) => `${10 + p(80)} x ${10 + p(80)} cm`,
  percentages: (p) => `${p(90)}.${1 + p(9)}%, ${p(90)}.${1 + p(9)}%`,
  "one decimal": (p) => `${1 + p(89)}.${1000 + p(9000)}`,
  "order number": (p) => `#${some(p, 6)}`,
  // Neither number can be a latitude or a longitude, so a point could only come from wrapping or clamping.
  "pair out of range": (p) => `${190 + p(500)}.${1000 + p(9000)}, ${190 + p(500)}.${1000 + p(9000)}`,
}

/** A town is a fair answer to these, a point isn't. */
export const postcodes: Record<string, (p: Pick) => string> = {
  "five digits": (p) => `${10000 + p(89999)}`,
  "ZIP+4": (p) => `${10000 + p(89999)}-${some(p, 4)}`,
  Dutch: (p) => `${1000 + p(8999)} ${letter(p)}${letter(p)}`,
  British: (p) => `${["SW", "NE", "EH", "BS", "LS"][p(5)]}${1 + p(19)} ${1 + p(9)}${letter(p)}${letter(p)}`,
  Canadian: (p) => `${"KLMNV"[p(5)]}${1 + p(9)}${letter(p)} ${1 + p(9)}${letter(p)}${1 + p(9)}`,
  Japanese: (p) => `${100 + p(899)}-${some(p, 4)}`,
}
