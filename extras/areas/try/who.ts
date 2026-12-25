// Who holds the key of each text given, and by which of their names: node who.ts <folder> <text>...
import { resolve } from "node:path"
import { areas } from "../build/names.ts"
import { fold } from "../src/sound.ts"
const { open } = await import(resolve(process.argv[2], "index.js"))
const index = await open()
for (const text of process.argv.slice(3)) {
  const { key, full } = index.keysOf(fold(text))
  console.log(`${text} [${key} ${full}] ->`, index.candidates(text).map((a: any) => `${a.kind} ${a.name}, ${a.country} (${a.town}, ${a.confidence})`).join(" | ") || "nothing")
  for (const a of areas) { const names = a.folds.filter((f) => index.keysOf(f).key === key); if (names.length) console.log(`    ${a.country} ${a.name}: ${names.length} of ${a.folds.length}: ${names.slice(0, 5).join(", ")}`) }
}
