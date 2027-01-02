import { readFileSync } from "node:fs"
import { brotliDecompressSync } from "node:zlib"

export const tree = brotliDecompressSync(readFileSync(new URL("../../../datasets/v8/reader/places.br", import.meta.url)))
