// node extras/postcodes/score/packages.ts <data file> <dist folder>...   Do the places of each forward package give a name and a country?
import { existsSync, readFileSync } from "node:fs"
import { brotliDecompressSync } from "node:zlib"
import { open, openTowns } from "../src/index.ts"

const [data, ...folders] = process.argv.slice(2)
const codes = new Uint8Array(brotliDecompressSync(readFileSync(data)))
const read = (path: string) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }
for (const folder of folders) {
  const names = existsSync(`${folder}/names.txt`) ? read(`${folder}/names.txt`) : undefined
  const postcodes = open(codes, { towns: openTowns(read(`${folder}/places.bin`), names) })
  console.log(folder, ["10115 Berlin", "75018", "59440 Dourlers", "90210", "SW1A 1AA", "Mumbai 400001"].map((t) => { const [a] = postcodes.find(t); return `${a?.name}, ${a?.region}, ${a?.country}` }).join(" | "))
}
