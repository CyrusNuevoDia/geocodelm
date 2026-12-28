// node packs/join/build/package-extras.ts <dist-dir>
import { execFileSync } from "node:child_process"
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

if (process.argv.length !== 3) throw new Error("Usage: node package-extras.ts <dist-dir>")
const dist = resolve(process.argv[2])
const root = fileURLToPath(new URL("../", import.meta.url))
const repoRoot = resolve(root, "../..")
const manifest = join(dist, "package.json")
const pkg = JSON.parse(readFileSync(manifest, "utf8"))
const adapters = ["geojson", "maplibre", "leaflet", "compat"]

const MIT_LICENSE = `MIT License

Copyright (c) 2026 geocodelm contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

function bundle(entry: string, name: string) {
  const cli = name === "cli"
  const output = join(dist, name + ".js")
  execFileSync("bun", ["build", entry, "--format=esm", cli ? "--target=node" : "--target=browser",
    "--external=geocodelm", "--external=*/index.js", "--external=node:*", "--outfile=" + output],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] })
  const code = readFileSync(output, "utf8")
    .replace(/(\bfrom\s*|\bimport\s*\(?\s*)["'](?:geocodelm|(?:\.\.?\/)+(?:dist\/)?index\.js)["']/g, '$1"./index.js"')
  writeFileSync(output, cli ? "#!/usr/bin/env node\n" + code.replace(/^#!.*\n/, "") : code)
  if (cli) chmodSync(output, 0o755)
}

// Keep the public types above the functions and explicit return types on each
// signature. This lets the Node + Bun build ship declarations without tsc.
function declarations(entry: string) {
  const source = readFileSync(entry, "utf8")
  const header = source.slice(0, source.indexOf("export function "))
    .replace(/^import \{.*\n/gm, "")
    .replaceAll("../dist/index.js", "./index.js").replaceAll("./geojson.ts", "./geojson.js")
  const signatures = source.match(/^export function .+$/gm) ?? []
  const overloads = signatures.filter(line => !line.endsWith(" {"))
  if (!signatures.length) throw new Error("Missing adapter signatures in " + entry)
  return header + (overloads.length ? overloads : signatures).map(line =>
    line.replace(/ \{$/, "")
  ).join("\n") + "\n"
}

for (const name of adapters) {
  const entry = join(root, "adapters", name + ".ts")
  bundle(entry, name)
  writeFileSync(join(dist, name + ".d.ts"), declarations(entry))
  pkg.exports["./" + name] = { types: "./" + name + ".d.ts", default: "./" + name + ".js" }
}

if (existsSync(join(dist, "world-worker.js")) || pkg.exports?.["./world-worker"]) {
  pkg.exports["./world-worker"] ??= "./world-worker.js"
}

const cli = join(root, "cli/index.ts")
if (existsSync(cli)) {
  bundle(cli, "cli")
  pkg.bin = { geocodelm: "./cli.js" }
}

writeFileSync(join(dist, "LICENSE"), MIT_LICENSE)
const readme = join(repoRoot, "README.md")
if (existsSync(readme)) copyFileSync(readme, join(dist, "README.md"))

pkg.license = "MIT"
pkg.keywords = [...new Set([...(pkg.keywords ?? []), "geocoding", "reverse-geocoding", "autocomplete", "geojson", "maplibre", "leaflet", "offline"])]
pkg.files = [
  "*.js",
  "*.d.ts",
  "world-worker.js",
  "compat.js",
  "compat.d.ts",
  "files/",
  "suggest.bin",
  "manifest.json",
  "LICENSE",
  "NOTICE",
  "README.md",
]
for (const peer of ["@maplibre/maplibre-gl-geocoder", "leaflet"]) {
  pkg.peerDependencies ??= {}
  pkg.peerDependenciesMeta ??= {}
  pkg.peerDependencies[peer] ??= "*"
  pkg.peerDependenciesMeta[peer] = { optional: true }
}
writeFileSync(manifest, JSON.stringify(pkg, null, 2) + "\n")
