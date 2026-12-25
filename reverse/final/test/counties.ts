// node reverse/final/test/counties.ts
//
// Every name of a Chinese county, city or district, for score.ts. The files don't say which county a Chinese township or
// village belongs to, so an answer that names one can't be judged. An answer that names another county can.
import { createReadStream, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { keys } from "./names.ts"

const data = new URL("../../../data/regions/test/", import.meta.url).pathname
const found = new Set<string>()
for await (const line of createInterface({ input: createReadStream(data + "admins.tsv") })) {
  const c = line.split("\t")
  if (c[8] === "CN" && (c[7] === "ADM3" || c[7] === "ADM2")) for (const name of [c[1], c[2], ...c[3].split(",")]) if (name) for (const k of keys(name)) found.add(k)
}
writeFileSync(data + "counties.json", JSON.stringify([...found]))
console.log(found.size, "names of Chinese counties and prefectures")
