// node extras/text/build/ask.ts <package> <name>   Asks the package about every stretch in data/text/ask-<name>.json that data/text/answers-<name>.json
// lacks, on all cores.
import { fork } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { resolve } from "node:path"

const [folder, name] = process.argv.slice(2)
if (process.send) {
  const { open } = await import(resolve(folder, "dist/index.js"))
  const geocoder = await open()
  process.on("message", (texts: string[]) => process.send!(texts.map((text) => [text, geocoder.forward(text)]), () => process.exit()))
  process.send("ready")
} else {
  const path = `data/text/answers-${name}.json`
  const answers = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}
  const wanted: string[] = JSON.parse(readFileSync(`data/text/ask-${name}.json`, "utf8")).filter((text: string) => !(text in answers))
  const workers = Math.min(availableParallelism(), 16, Math.ceil(wanted.length / 20))
  const started = performance.now()
  await Promise.all(Array.from({ length: workers }, (_, w) => new Promise<void>((done) => {
    const child = fork(import.meta.filename, [folder])
    child.on("message", (got: any) => {
      if (got === "ready") return child.send(wanted.filter((_, i) => i % workers === w))
      for (const [text, answer] of got) answers[text] = answer
    })
    child.on("exit", () => done())
  })))
  writeFileSync(path, JSON.stringify(answers))
  console.log(`${wanted.length} stretches asked in ${Math.round((performance.now() - started) / 1000)} s with ${workers} workers`)
}
