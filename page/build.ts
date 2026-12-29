// node page/build.ts packs/join/dist reverse/final2/2mb/dist data/page/site
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gzipSync } from "node:zlib"

const [dist, reverse, out] = process.argv.slice(2).map(p => resolve(p))
if (!out || out !== resolve(import.meta.dirname, "../data/page/site")) throw new Error("Expected data/page/site as output")
const { files, wasm, buildId: manifestId } = JSON.parse(readFileSync(`${dist}/manifest.json`, "utf8"))
const names = Object.keys(files).filter(name => !name.startsWith("reverse-"))
for (const key of ["router", "cities", "suggest", "index", "words", "rare"]) {
  if (!files[key]) throw new Error(`Missing ${key} in SDK manifest`)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/files`, { recursive: true })
copyFileSync(`${import.meta.dirname}/index.html`, `${out}/index.html`)
copyFileSync(`${import.meta.dirname}/how-it-works.html`, `${out}/how-it-works.html`)
for (const name of ["world.png", "mascot.svg"]) {
  const source = `${import.meta.dirname}/${name}`
  if (existsSync(source)) copyFileSync(source, `${out}/${name}`)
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
const entry = `${out}/entry.ts`
const source = readFileSync(`${import.meta.dirname}/package.ts`, "utf8")
  .replace("../packs/join/geocoder.ts", resolve(import.meta.dirname, "../packs/join/geocoder.ts"))
  .replace("../packs/join/suggest-engine.ts", resolve(import.meta.dirname, "../packs/join/suggest-engine.ts"))
  .replace("geocodelm-page/world", `${dist}/world.js`)
  .replace("geocodelm-page/reverse", `${reverse}/index.js`)
writeFileSync(entry, source)
try {
  execFileSync("bun", ["build", entry, "--target=browser", "--format=esm", "--minify", "--external=node:*",
    `--define=ASSETS=${JSON.stringify(config)}`, `--outfile=${out}/geocodelm.js`], { stdio: "inherit" })
} finally {
  rmSync(entry)
}
const assets = readdirSync(`${out}/files`)
const bytes = assets.reduce((sum, file) => sum + statSync(`${out}/files/${file}`).size, statSync(`${out}/geocodelm.js`).size)
console.log(`${config.countries.length} countries, ${assets.length} assets + JS, ${bytes.toLocaleString("en")} bytes (build ${buildId})`)
