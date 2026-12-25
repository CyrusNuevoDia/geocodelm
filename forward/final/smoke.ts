// In the cloud: node forward/final/smoke.ts <package folder>...   A few searches by hand, to see that a package works at all and what villages add.
import { resolve } from "node:path"
const SEARCHES = ["San Fransisco CA", "Springfield, Illinois", "Мюнхен", "東京都渋谷区", "Münich", "Peru", "12 rue de la Paix, 75002 Paris", "Bavaria", "Oberkaltbrunn", "Hinterzarten", "Kleinkleckersbach", "后家村", "Ивановка", "馬籠", "banana", "asdfgh", "N/A", "Savannah Guthrie", ""]
for (const folder of process.argv.slice(2)) {
  const { forward } = await (await import(resolve(folder, "dist/index.js"))).open()
  console.log(folder)
  for (const text of SEARCHES) {
    const hit = forward(text)
    console.log(`  ${JSON.stringify(text)} -> ${hit ? `${hit.name}, ${hit.region}, ${hit.country} ${hit.lat.toFixed(3)},${hit.lng.toFixed(3)} (${hit.confidence.toFixed(2)})` : "nothing"}`)
  }
}
