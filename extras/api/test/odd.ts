// node extras/api/test/odd.ts <joined package>   Text nobody would call a place, through every function. Nothing may throw, and nothing may take long.
import { resolve } from "node:path"
import { random } from "../../../bench/noise.ts"

const g = await import(resolve(process.argv[2], "dist/index.js"))
const next = random("odd")
const POOL = ["\0", "\ud800", "\udc00", "\u200b", "\u202e", "́", "🏝️", "👩‍👩‍👧", "東", "京", "ا", "ی", "क", "्", "ß", "İ", "ﬁ", " ", " ", "\n", "\t", ",", ",", ".", "-", "'", "\"", "(", ")", "°", "′", "N", "S", "0", "1", "7", "9", "٣", "a", "e", "o", "n", "Paris", "New", "de", "Straße", "http://", "%", "%E0%A4%A", "&", "=", "/", "\\", "$1", "^", "[", "]", "{", "}", "*", "+", "?", "|"]
const texts = [
  " ", "\n\n", ",", ",,,,", "，", "()", "-", "'", "\"\"", "?q=", "geo:", "geo:1", "geo:999,999", "https://maps.google.com/?q=%", "https://www.google.com/maps/@", "1e999, 1e999", "NaN, NaN", "constructor", "__proto__", "toString", "hasOwnProperty",
  "a", "é", "京", "🏝️", "\ud83c", "\0\0\0", "x".repeat(5000), "Paris ".repeat(1000), "1234567890".repeat(200), ",".repeat(3000), "東京".repeat(500), "́".repeat(300), "Paris, ".repeat(500), "90210 ".repeat(300), "-".repeat(3000), "°'\"".repeat(500),
  ...Array.from({ length: 1500 }, () => Array.from({ length: 1 + Math.floor(next() * 14) }, () => POOL[Math.floor(next() * POOL.length)]).join("")),
]
let threw = 0
const slow: [number, string, string][] = []
for (const text of texts) for (const [name, ask] of [["geocode", () => g.geocode(text)], ["geocode with a country", () => g.geocode(text, { country: "FR" })], ["candidates", () => g.candidates(text, { near: { lat: 0, lng: 180 } })], ["places", () => g.places(text)]] as const) {
  const at = performance.now()
  try {
    const answer = await ask()
    for (const place of [answer].flat()) if (place && !(Number.isFinite(place.lat) && Number.isFinite(place.lng) && place.name && place.timezone && place.confidence >= 0 && place.confidence <= 1)) throw new Error(`a bad answer: ${JSON.stringify(place)}`)
  } catch (error: any) {
    if (threw++ < 15) console.log(name, JSON.stringify(text.slice(0, 60)), String(error.stack).split("\n").slice(0, 3).join(" | "))
  }
  slow.push([performance.now() - at, name, JSON.stringify(text.slice(0, 30)) + ` (${text.length})`])
}
console.log(`${texts.length} texts, ${slow.length} calls, ${threw} threw`)
for (const [ms, name, text] of slow.sort((a, b) => b[0] - a[0]).slice(0, 8)) console.log(`  ${ms.toFixed(0)} ms ${name} ${text}`)
