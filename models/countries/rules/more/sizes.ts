// node models/countries/rules/more/sizes.ts <folder>... : bytes after brotli, settlements and other names of the packs in each folder
import { readdirSync, readFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import type { Header } from "../../engine/format.ts"

for (const folder of process.argv.slice(2)) for (const file of readdirSync(folder).filter((f) => f.endsWith(".bin") && f !== "router.bin")) {
  const raw = readFileSync(`${folder}/${file}`)
  const bytes = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }).length
  const asian = raw.toString("latin1", 0, 4) === "ASIA"
  const header: Header = JSON.parse(raw.toString("utf8", asian ? 8 : 4, (asian ? 8 : 4) + raw.readUInt32LE(asian ? 4 : 0)))
  const altShared = asian ? 0 : header.sizes[13]
  console.log(`${folder} ${file} ${bytes} bytes${bytes > 1_000_000 ? " TOO LARGE" : ""}, ${header.towns} settlements, ${asian ? "?" : altShared} other names`)
}
