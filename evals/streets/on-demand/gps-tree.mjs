import { readFileSync } from "node:fs"
import { brotliDecompressSync } from "node:zlib"

export const tree = brotliDecompressSync(readFileSync(new URL("../../../datasets/v6/reader/gps.br", import.meta.url)))
