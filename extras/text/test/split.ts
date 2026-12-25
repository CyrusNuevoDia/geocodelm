// node extras/text/test/split.ts <folder of new texts> <out dir>   Sorts new wordings into the two halves by hash. Prints counts only.
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const [from, out] = process.argv.slice(2)
for (const file of readdirSync(from).filter((f) => f.endsWith(".txt"))) {
  const lines = readFileSync(resolve(from, file), "utf8").trimEnd().split("\n").filter((line) => !line.startsWith("#"))
  const isHeld = (line: string) => createHash("sha256").update(`${file.slice(0, 2)}:${line.replace(/^\w+\*? /, "")}`).digest()[0] % 2 === 1
  for (const [half, keep] of [["tuning", false], ["held", true]] as const) {
    const of = lines.filter((line) => isHeld(line) === keep)
    mkdirSync(resolve(out, half), { recursive: true })
    writeFileSync(resolve(out, half, file), of.join("\n") + "\n")
    console.log(file, half, of.length)
  }
}
