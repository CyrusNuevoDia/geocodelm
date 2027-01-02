// node apps/web/build.ts dist models/reverse/2mb/dist datasets/page/site
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gzipSync } from "node:zlib"

const [dist, reverse, site] = process.argv.slice(2).map(p => resolve(p))
if (!site || site !== resolve(import.meta.dirname, "../../datasets/page/site")) throw new Error("Expected datasets/page/site as output")
rmSync(site, { recursive: true, force: true })
mkdirSync(site, { recursive: true })
for (const name of [
  "how-it-works.html", "mascot.svg", "pin.svg",
  "alps.webp", "launch.mp4", "share.png", "site.css", "benchmarks.js",
]) copyFileSync(`${import.meta.dirname}/${name}`, `${site}/${name}`)
const versionedAssets = ["site.css", "benchmarks.js"].map(name => {
  const hash = createHash("sha256").update(readFileSync(`${site}/${name}`)).digest("hex").slice(0, 12)
  return [name, `${name}?v=${hash}`] as const
})
for (const page of ["index.html", "comparison.html"]) {
  let html = readFileSync(`${import.meta.dirname}/${page}`, "utf8")
  for (const [name, versioned] of versionedAssets) html = html.replace(`"${name}"`, `"${versioned}"`)
  writeFileSync(`${site}/${page}`, html)
}
writeFileSync(`${site}/.nojekyll`, "")

// Pages uses the published packages. Local builds exercise the release
// candidates with the same relative URLs, including their model files.
for (const name of ["forward", "reverse"]) {
  const workspace = resolve("packages", name)
  const { version } = JSON.parse(readFileSync(resolve(workspace, "package.json"), "utf8"))
  const dir = resolve(site, name)
  mkdirSync(dir)
  if (!process.env.CI && existsSync(resolve(workspace, "dist/addresses.js"))) {
    cpSync(resolve(workspace, "dist"), dir, { recursive: true })
  } else {
    const file = execFileSync("npm", ["pack", "@geocodelm/" + name + "@" + version, "--silent", "--ignore-scripts"],
      { cwd: dir, encoding: "utf8" }).trim()
    execFileSync("tar", ["-xzf", file, "--strip-components=2", "package/dist"], { cwd: dir })
    rmSync(resolve(dir, file))
  }
  for (const file of readdirSync(dir)) {
    if (!/^(?:(?:addresses|index|world|reverse|chunk-[\w-]+)\.js|files|NOTICE|LICENSE)$/.test(file)) rmSync(resolve(dir, file))
  }
}

// Only the offline film renderer needs the private SDK and country files.
if (process.env.CI) process.exit(0)
const out = resolve(site, "../film")
const { files, wasm, buildId: manifestId } = JSON.parse(readFileSync(`${dist}/manifest.json`, "utf8"))
const names = Object.keys(files).filter(name => !name.startsWith("reverse-"))
for (const key of ["router", "cities", "suggest", "index", "words", "rare"]) {
  if (!files[key]) throw new Error(`Missing ${key} in SDK manifest`)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/files`, { recursive: true })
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
