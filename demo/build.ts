// node demo/build.ts [direction/size=package folder]...
//
// Gathers the page and its packages into demo/dist, ready for any static host. By default it takes the encoders.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"

const root = new URL("../", import.meta.url)
const out = new URL("demo/dist/", root)
const FAKES_ALLOWED = 0.05
const SIZES = ["1mb", "2mb", "5mb", "10mb"]
const chosen = process.argv.slice(2).length
  ? process.argv.slice(2).map((a) => a.split("="))
  : ["forward", "reverse"].flatMap((d) => SIZES.map((s) => [`${d}/${s}`, `${d}/encoder/${s}`]))

rmSync(out, { recursive: true, force: true })
mkdirSync(new URL("packages/", out), { recursive: true })
for (const file of ["index.html", "style.css", "main.js", "painter.js"]) cpSync(new URL(`demo/${file}`, root), new URL(file, out))

/** The confidence that 95% of the benchmark's made-up names stay under, so that nonsense gets no pin. Same rule as bench/score.ts. */
async function cutoffOf(dist: URL) {
  const geocoder = await (await import(new URL("index.js", dist).href)).open()
  const made = readFileSync(new URL("data/bench/dev.jsonl", root), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line)).filter((r) => r.kind === "fake")
  const confidences = made.map((r) => geocoder.forward(r.query)?.confidence ?? -Infinity).sort((a, b) => b - a)
  return confidences[Math.floor(confidences.length * FAKES_ALLOWED)]
}

const manifest: Record<string, any> = { forward: {}, reverse: {} }
for (const [name, folder] of chosen) {
  const dist = new URL(`${folder}/dist/`, root)
  if (!existsSync(new URL("index.js", dist))) {
    console.warn(`skipped ${name}: no build in ${folder}`)
    continue
  }
  const [direction, size] = name.split("/")
  cpSync(dist, new URL(`packages/${name}/`, out), { recursive: true })
  manifest[direction][size] = { path: name, files: readdirSync(dist).filter((f) => f !== "index.js") }
  if (direction === "forward") manifest.forward[size].cutoff = await cutoffOf(dist)
}
writeFileSync(new URL("packages/manifest.json", out), JSON.stringify(manifest))
console.log(JSON.stringify(manifest))
