// node extras/text/build/speed.ts   Time and questions for longer texts, made from the tuning half's texts in the package's own order.
import { readFileSync } from "node:fs"
import { asked, open } from "../open.ts"

const rows = readFileSync("data/text-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.test === "text")
const geocoder = await open()
let t = performance.now()
geocoder.places("Paris")
console.log(`first call, which makes the index: ${Math.round(performance.now() - t)} ms`)
for (const r of rows.slice(0, 100)) geocoder.places(r.text)
const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]
for (const [what, of, words] of [["English", (r: any) => r.language === "en", 500], ["prose in Latin letters", (r: any) => !["ja", "zh", "ar", "ru", "en"].includes(r.language), 500], ["Arabic", (r: any) => r.language === "ar", 500], ["Russian", (r: any) => r.language === "ru", 500], ["Japanese, 1,000 letters", (r: any) => r.language === "ja", 0], ["Chinese, 1,000 letters", (r: any) => r.language === "zh", 0]] as const) {
  const texts: string[] = []
  let text = ""
  // The four fills of a wording lie together, so take texts from all over.
  const own = rows.filter(of).map((r, i, all) => all[(i * 37) % all.length].text)
  for (const part of [...own, ...own]) {
    text += (text && "\n\n") + part
    if (words ? text.split(/\s+/).length >= words : text.length >= 1000) { texts.push(text); text = "" }
  }
  const [times, counts, found] = [[] as number[], [] as number[], [] as number[]]
  for (const long of texts.slice(0, 5)) {
    asked.count = 0
    t = performance.now()
    found.push(geocoder.places(long).length)
    times.push(performance.now() - t)
    counts.push(asked.count)
  }
  console.log(`${what}: ${texts.slice(0, 5).length} texts, median ${Math.round(median(times))} ms, slowest ${Math.round(times.at(-1)!)} ms, ${median(counts)} questions, ${median(found)} places`)
}
const [times, counts] = [[] as number[], [] as number[]]
for (const r of rows) { asked.count = 0; t = performance.now(); geocoder.places(r.text); times.push(performance.now() - t); counts.push(asked.count) }
console.log(`one short text: median ${median(times).toFixed(1)} ms, 95th percentile ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms, ${(counts.reduce((a, b) => a + b) / counts.length).toFixed(2)} questions on average`)
