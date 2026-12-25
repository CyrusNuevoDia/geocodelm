// What test/score.ts scores: this module with the places of a forward package, as it runs in practice. TOWNS picks the package, and forward/table's have their names in a file of their own.
import { existsSync, readFileSync } from "node:fs"
import { open as openPostcodes, openTowns } from "../src/index.ts"

const dist = new URL(`../../../${process.env.TOWNS ?? "forward/both/10mb"}/dist/`, import.meta.url)
const read = (name: string) => { const b = readFileSync(new URL(name, dist)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }
export const open = (bytes: Uint8Array) => openPostcodes(bytes, { towns: openTowns(read("places.bin"), existsSync(new URL("names.txt", dist)) ? read("names.txt") : undefined) })
