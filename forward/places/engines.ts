// node forward/places/engines.ts <file> <benchmark|release>, and the same with bun
//
// Prints a fingerprint of a file's answers to 100,000 of its names. JavaScriptCore (bun, Safari) must print what V8 (node, Chrome, Workers) does.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { open } from "./reader.ts"

const [file, which] = process.argv.slice(2)
const { find, names } = open(new Uint8Array(readFileSync(file)))
const lines = readFileSync(resolve(import.meta.dirname, `../../data/villages/${which}.tsv`), "utf8").split("\n")
const print = createHash("sha256")
let wrong = 0
for (let i = 0; i < 100_000; i++) {
  const [name, , , region] = lines[Math.floor((i * names) / 100_000)].split("\t")
  const hit = find(name)
  wrong += +(hit?.region !== region)
  print.update(JSON.stringify(hit))
}
console.log("bun" in process.versions ? "JavaScriptCore" : "V8", print.digest("hex"), `${wrong} with the wrong region`)
