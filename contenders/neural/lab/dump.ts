import { writeFileSync } from "node:fs"
import { loadTrain } from "../places.ts"
const { places } = loadTrain()
const work = new URL("../work/", import.meta.url)
writeFileSync(new URL("names.txt", work), places.map((p) => p.name + "\n").join(""))
const codes = [...new Set(places.map((p) => p.code))], countries = [...new Set(places.map((p) => p.country))]
writeFileSync(new URL("name_region.bin", work), Uint16Array.from(places, (p) => codes.indexOf(p.code)))
writeFileSync(new URL("name_country.bin", work), Uint16Array.from(places, (p) => countries.indexOf(p.country)))
