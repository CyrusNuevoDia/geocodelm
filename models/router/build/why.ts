// node models/router/build/why.ts <router.bin> <search>... : what the router says, and which names and postcodes it knew.
import { readFileSync } from "node:fs"
import { openRouter } from "../src/index.ts"
import { openKnown, words } from "../src/text.ts"

const [path, ...searches] = process.argv.slice(2)
const file = readFileSync(path)
const router = openRouter(new Uint8Array(file).buffer)
const [, bits, dim, hidden, , countries] = new Uint32Array(new Uint8Array(file).buffer, 0, 8)
const lists = 64 + countries * 10 + 4 * (dim + 2 * hidden + hidden + countries + 1) + hidden * dim + hidden * (countries + 1) + (2 ** bits * dim) / 2
const known = openKnown(new Uint8Array(file).subarray(lists))
const code = (c: number) => file.toString("latin1", 64 + c * 2, 66 + c * 2)
for (const text of searches) {
  const list = words(text)
  const names = list.flatMap((_, i) => list.slice(i).map((_, n) => list.slice(i, i + n + 1).map((w) => w.text).join(" "))).map((name) => [name, known.names(name)] as const).filter(([, found]) => found)
  console.log(text, "->", router.route(text, 4).map((r) => `${r.country} ${r.probability.toFixed(2)}`).join(", ") || "nothing", "|", names.map(([name, found]) => `${name}: ${found!.map((f) => `${code(f.country)}/${f.share}`).join(" ")}`).join("; "), "|", list.filter((w) => /^\d+$/.test(w.text)).map((w) => `${w.text}: ${known.codes(w.text).map(code)}`).join("; "))
}
