// Villages typed in their own script, from memory, against the village store. node cloud/try/villages.ts <file.bin>
import { readFileSync } from "node:fs"
import { distanceKm } from "../../bench/places.ts"
import { open } from "../../forward/places/reader.ts"
const store = open(new Uint8Array(readFileSync(process.argv[2]))) as any
const ask = store.find ?? store.lookup ?? store.ask
const TRUE: [string, number, number][] = [["白川村", 36.27, 136.90], ["馬籠", 35.53, 137.57], ["大原", 35.12, 135.83], ["宏村", 30.00, 117.98], ["西江", 26.49, 108.17], ["周庄", 31.11, 120.85], ["九份", 25.11, 121.84], ["Οία", 36.46, 25.38], ["Μονεμβασιά", 36.69, 23.05], ["Αράχωβα", 38.48, 22.58], ["Ясная Поляна", 54.07, 37.53], ["Кижи", 62.07, 35.22], ["Диканька", 49.82, 34.53], ["Пирогово", 50.35, 30.52], ["양동마을", 36.00, 129.25], ["Tepoztlán", 18.98, -99.10], ["Coober Pedy", -29.01, 134.75], ["Hallstatt", 47.56, 13.65]]
console.log(Object.keys(store))
for (const [name, lat, lng] of TRUE) { const hits = [ask.call(store, name)].flat().filter(Boolean); console.log(name, hits.length ? hits.map((h: any) => `${h.country} ${Math.round(distanceKm(h.lat, h.lng, lat, lng))} km`).join(", ") : "nothing") }
