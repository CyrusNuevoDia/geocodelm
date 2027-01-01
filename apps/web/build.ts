// node apps/web/build.ts dist models/reverse/2mb/dist datasets/page/site
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gzipSync } from "node:zlib"

const [dist, reverse, out] = process.argv.slice(2).map(p => resolve(p))
if (!out || out !== resolve(import.meta.dirname, "../../datasets/page/site")) throw new Error("Expected datasets/page/site as output")
const { files, wasm, buildId: manifestId } = JSON.parse(readFileSync(`${dist}/manifest.json`, "utf8"))
const names = Object.keys(files).filter(name => !name.startsWith("reverse-"))
for (const key of ["router", "cities", "suggest", "index", "words", "rare"]) {
  if (!files[key]) throw new Error(`Missing ${key} in SDK manifest`)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/files`, { recursive: true })
for (const name of [
  "playground.html", "how-it-works.html", "world.png", "mascot.svg", "pin.svg",
  "alps.webp", "launch.mp4", "share.png", "site.css", "benchmarks.js",
]) copyFileSync(`${import.meta.dirname}/${name}`, `${out}/${name}`)
for (const page of ["index.html", "benchmarks.html"]) {
  let html = readFileSync(`${import.meta.dirname}/${page}`, "utf8")
  for (const asset of ["site.css", "benchmarks.js"]) {
    const hash = createHash("sha256").update(readFileSync(`${out}/${asset}`)).digest("hex").slice(0, 12)
    html = html.replace(`"${asset}"`, `"${asset}?v=${hash}"`)
  }
  writeFileSync(`${out}/${page}`, html)
}
writeFileSync(`${out}/.nojekyll`, "")

// Keep the SDK's opaque gzip bodies. No base64 overhead or server-side content encoding.
for (const name of names) copyFileSync(`${dist}/files/gz/${name}.bin`, `${out}/files/${name}.bin`)
const map = readdirSync(reverse).filter(name => name.endsWith(".bin")).sort()
const reverseHash = createHash("sha256")
for (const file of map) {
  const raw = readFileSync(`${reverse}/${file}`)
  reverseHash.update(file).update(raw)
  writeFileSync(`${out}/files/reverse-${file}`, gzipSync(raw, { level: 9 }))
}
for (const file of wasm) {
  const folder = file === "map.wasm" ? reverse : `${dist}/files/wasm`
  if (file === "map.wasm") reverseHash.update(readFileSync(`${folder}/${file}`))
  copyFileSync(`${folder}/${file}`, `${out}/files/${file}`)
}

const buildId = `${manifestId ?? "dev"}-${reverseHash.digest("hex").slice(0, 8)}`
const config = {
  buildId,
  countries: names.filter(name => /^[A-Z]{2}$/.test(name)),
  sizes: Object.fromEntries([
    ...names.map(name => [name, files[name].raw]),
    ...map.map(file => ["reverse-" + file, statSync(`${reverse}/${file}`).size]),
  ]),
  world: [...names.filter(name => name.startsWith("world-")).map(name => name.slice(6)), ...wasm.filter((f: string) => f !== "map.wasm")],
  map: [...map, "map.wasm"],
}
const paths = {
  "geocodelm-page/world": [`${dist}/world.js`],
  "geocodelm-page/reverse": [`${reverse}/index.js`],
}
execFileSync("bun", ["build", `${import.meta.dirname}/package.ts`, "--target=browser", "--format=esm", "--minify", "--external=node:*",
  `--tsconfig-raw=${JSON.stringify({ compilerOptions: { paths } })}`,
  `--define=ASSETS=${JSON.stringify(config)}`, `--outfile=${out}/geocodelm.js`], { stdio: "inherit" })
const assets = readdirSync(`${out}/files`)
const bytes = assets.reduce((sum, file) => sum + statSync(`${out}/files/${file}`).size, statSync(`${out}/geocodelm.js`).size)
console.log(`${config.countries.length} countries, ${assets.length} assets + JS, ${bytes.toLocaleString("en")} bytes (build ${buildId})`)
