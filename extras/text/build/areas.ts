// AREAS=... node extras/text/build/areas.ts   Countries and regions that places() finds: in Chromium's messages, which hardly name any, and in the tuning half.
import { readFileSync } from "node:fs"
import { open } from "../open.ts"
import { messages } from "./messages.ts"

const geocoder = await open()
const areasIn = (text: string) => geocoder.places(text).filter((p: any) => p.kind !== "town")
for (const language of ["en", "de", "fr", "es", "it", "pt", "nl", "pl", "tr", "ru", "ja", "zh", "ar", "sv", "fi", "vi", "ko"]) {
  const list = messages(language).filter((m, i) => i % 9 === 0 && m.length > 10)
  const found = list.flatMap((text) => areasIn(text).map((a: any) => `${a.text}=${a.name} (${text.slice(Math.max(0, a.start - 25), a.end + 15).replaceAll("\n", " ")})`))
  console.log(`${language}: ${found.length} in ${list.length} messages. ${found.slice(0, 6).join("; ")}`)
}
const rows = readFileSync("data/text-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.test === "text")
let [right, wrong] = [0, 0]
for (const row of rows) for (const a of areasIn(row.text)) {
  const ok = row.areas.some((b: any) => a.start < b.end && a.end > b.start && a.country === b.country)
  ok ? right++ : wrong++
  if (!ok) console.log(`   ${row.language} ${a.text}=${a.name}, ${a.country}: ${row.text.slice(Math.max(0, a.start - 30), a.end + 30).replaceAll("\n", " / ")}`)
}
console.log(`tuning half: ${right} right and ${wrong} wrong of ${right + wrong} areas given`)
