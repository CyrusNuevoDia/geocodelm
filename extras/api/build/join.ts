// See build.sh.
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"

const extras = resolve(import.meta.dirname, "../..")
const [forward, reverse] = process.argv.slice(2, 4).map((path) => (path === "-" ? undefined : resolve(path)))
const out = resolve(process.argv[4])
if (!forward && !reverse) throw new Error("nothing to join")
for (const dist of [forward, reverse]) if (dist && !existsSync(`${dist}/index.js`)) throw new Error(`${dist} has no index.js`)

const KB = 1000
const weigh = (path: string) => brotliCompressSync(readFileSync(path), { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: readFileSync(path).length } }).length
const dataOf = (dist: string) => readdirSync(dist).filter((name) => name !== "index.js")
const sizeOf = (dist: string) => readdirSync(dist).reduce((sum, name) => sum + weigh(join(dist, name)), 0)

/** The larger file helps only where there's room, and the smallest one makes addresses worse (extras/postcodes/NOTES.md). */
function codesFor(bytes: number) {
  const asked = process.env.POSTCODES
  if (asked) return asked === "none" ? undefined : asked
  return bytes < 1500 * KB ? undefined : bytes < 3500 * KB ? "2mb" : bytes < 6000 * KB ? "5mb" : "10mb"
}

mkdirSync(out, { recursive: true })
for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true }) // the folder itself may be a link
const temporary = mkdtempSync("/tmp/join-")

/** Copies a data file. Wrangler would hand a Worker .txt and .json files as something else than bytes, so all but WASM end in .bin. */
function put(from: string, folder: string, name: string) {
  const to = `${folder}/${/\.(bin|wasm)$/.test(name) ? name : `${name}.bin`}`
  mkdirSync(join(out, folder), { recursive: true })
  copyFileSync(from, join(out, to))
  return `file("./${to}")`
}
const listed = (dist: string, folder: string) => `{\n${dataOf(dist).map((name) => `    ${JSON.stringify(name)}: ${put(join(dist, name), folder, name)},`).join("\n")}\n  }`

/** Bun can't leave out a file that sits next to the one it writes, so in the source those are called geocodelm/<name>. */
const EXTERNAL = ["geocodelm/*", "*.bin", "*.wasm", "node:*"]
function bundle(source: string, name: string, minify = true) {
  const entry = join(temporary, name.replace(/js$/, "ts"))
  writeFileSync(entry, source)
  const to = join(out, name)
  execFileSync("bun", ["build", entry, "--target=browser", "--format=esm", ...(minify ? ["--minify"] : []), ...EXTERNAL.map((e) => `--external=${e}`), `--outfile=${to}`], { stdio: ["ignore", "ignore", "inherit"] })
  writeFileSync(to, readFileSync(to, "utf8").replace(/(["'`])geocodelm\/(\w+)\1/g, '"./$2.js"'))
}

const parts: string[] = []
const names: string[] = []
if (forward) {
  const codes = codesFor(sizeOf(forward))
  parts.push(`const forward = once(async () => (await import("geocodelm/forward")).connect({
  towns: ${listed(forward, "forward")},
  areas: ${put(`${extras}/areas/dist/areas.bin`, "forward", "areas.bin")},${codes ? `\n  codes: ${put(`${extras}/postcodes/dist/${codes}.bin`, "forward", "postcodes.bin")},` : ""}
}))`)
  for (const name of ["geocode", "candidates", "places"]) parts.push(`export const ${name} = async (...given) => (await forward()).${name}(...given)`)
  names.push("geocode", "candidates", "places")
  bundle(`import { create } from "${forward}/index.js"\nimport { connect as join } from "${extras}/api/src/forward.ts"\nexport const connect = (files: any) => join(create as any, files)`, "forward.js")
  copyFileSync(`${extras}/text/dist/index.js`, join(out, "text.js"))
  bundle(`export { open, openTowns, settle } from "${extras}/postcodes/src/index.ts"`, "postcodes.js")
}
if (reverse) {
  parts.push(`const reverse = once(async () => (await import("geocodelm/reverse")).connect(${listed(reverse, "reverse").replaceAll("\n  ", "\n")}))`)
  parts.push("export const reverseGeocode = async (...given) => (await reverse()).reverseGeocode(...given)")
  names.push("reverseGeocode")
  bundle(`import { create } from "${reverse}/index.js"\nimport { connect as join } from "${extras}/api/src/reverse.ts"\nexport const connect = (files: any) => join(create as any, files)`, "reverse.js")
}
copyFileSync(`${extras}/zones/dist/index.js`, join(out, "zones.js"))

const opened = `/** Only for this repo's scorers: everything loaded, and no promises. */
export const open = async () => Object.assign({}, ${[forward && "await (await forward()).open()", reverse && "await (await reverse()).open()"].filter(Boolean).join(", ")})`
const once = `import { once } from "${extras}/api/src/once.ts"\n`
// Vite and webpack only take along files whose whole \`new URL("...", import.meta.url)\` is written out.
const inBrowsers = parts.map((part) => part.replace(/file\(("[^"]+")\)/g, "file(new URL($1, import.meta.url))"))
bundle(`${once}
const file = (url: URL) => async () => {
  if (url.protocol === "file:") {
    const { readFile } = await import("node:fs/promises")
    const bytes = await readFile(url)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(\`\${url} answered \${response.status}\`)
  return response.arrayBuffer()
}
${[...inBrowsers, opened].join("\n")}`, "index.js", false)
// A Worker has no files to fetch: they're modules, and a WASM one can't be compiled from bytes there.
bundle(`${once}
${[...parts.map((part) => part.replace(/file\(("[^"]+")\)/g, "async () => (await import($1)).default")), opened].join("\n")}`, "worker.js", false)

writeFileSync(join(out, "index.d.ts"), ["place", forward && "forward", reverse && "reverse"].filter(Boolean).map((name) => readFileSync(`${extras}/api/types/${name}.d.ts`, "utf8")).join("\n"))
writeFileSync(join(out, "package.json"), `${JSON.stringify({ name: "geocodelm", version: "0.0.0", type: "module", sideEffects: false, exports: { ".": { types: "./index.d.ts", workerd: "./worker.js", default: "./index.js" } } }, null, 2)}\n`)
writeFileSync(join(out, "CREDITS.md"), `Places, regions, countries${forward ? ", postcodes" : ""} and time zones: GeoNames (https://www.geonames.org), CC BY 4.0. Time zone rules: the IANA tz project, public domain.\n${reverse ? "Areas of towns and regions: Overture Maps Foundation and OpenStreetMap contributors (https://overturemaps.org), ODbL.\n" : ""}`)

const sizes = new Map([...readdirSync(out, { recursive: true, withFileTypes: true })].filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(out.length + 1)).filter((name) => !/\.(d\.ts|json|md)$/.test(name)).map((name) => [name, weigh(join(out, name))]))
const sum = (test: (name: string) => boolean) => [...sizes].reduce((n, [name, size]) => n + (test(name) ? size : 0), 0)
console.log(`${out}: ${names.join(", ")}`)
for (const [name, size] of sizes) console.log(`  ${name.padEnd(32)} ${(size / KB).toFixed(1).padStart(8)} KB`)
// zones.js serves both directions, and a browser never fetches worker.js.
for (const [name, dist] of [["forward", forward], ["reverse", reverse]] as const) if (dist) {
  const [before, after] = [sizeOf(dist), sum((file) => file.startsWith(name) || ["zones.js", "index.js"].includes(file) || (name === "forward" && ["text.js", "postcodes.js"].includes(file)))]
  console.log(`${name}: ${(before / KB).toFixed(0)} KB alone, ${(after / KB).toFixed(0)} KB joined, so the extras add ${((after - before) / KB).toFixed(1)} KB`)
}
