// node packs/join/build/build.ts [world=forward/final/2mb] [reverse=reverse/final2/5mb] [sights=packs/sights/dist] [out=packs/join/dist] : makes the package that works in browsers, Node and Workers.
//
//   index.js    for browsers and Node: finds files/ beside itself
//   worker.js   for Workers: asks for files/ through what is called GEOCODELM in the Worker's settings (see packs/NOTES.md)
//   world.js    the package for the whole world, loaded when the packs aren't sure
//   reverse.js  the package for reverseGeocode()
//   files/br, files/gz   router.bin, cities.bin, one pack a country with its sights behind it, the sights of the countries that have two files, the indexes and words of packs/sights, and the data of the world and reverse packages. files/wasm has their WASM
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { joined } from "../../sights/format.ts"
import { promisify } from "node:util"
import { brotliCompress, constants, gzip } from "node:zlib"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const world = resolve(option("world", "forward/final/2mb"), "dist"), reverse = resolve(option("reverse", "reverse/final2/5mb"), "dist"), out = resolve(option("out", "packs/join/dist")), sights = resolve(option("sights", "packs/sights/dist"))
const here = resolve(import.meta.dirname, "..")
mkdirSync(out, { recursive: true })
for (const name of readdirSync(out)) rmSync(join(out, name), { recursive: true })
for (const folder of ["br", "gz", "wasm"]) mkdirSync(join(out, "files", folder), { recursive: true })

execFileSync(process.execPath, [join(here, "build/cities.ts"), `out=${join(out, "cities.bin")}`], { stdio: "inherit" })
const packs = readdirSync("packs/dist").filter((f) => /^[A-Z]{2}\.bin$/.test(f)).map((f) => f.slice(0, 2)).sort()
const apart = readdirSync(`${sights}/apart`).map((f) => f.slice(0, 2)).sort()
const parts = (folder: string) => { const all = readdirSync(folder).filter((f) => /\.(bin|txt|json|wasm)$/.test(f)); return { data: all.filter((f) => !f.endsWith(".wasm")), wasm: all.filter((f) => f.endsWith(".wasm")) } }
const { data, wasm } = parts(world), map = parts(reverse)
const sizes: Record<string, { raw: number; br: number; gz: number }> = {}
const [brotli, zip] = [promisify(brotliCompress), promisify(gzip)]
/** A country's pack, the smaller one if it had to make room, with its sights. */
function country(code: string) {
  const smaller = `${sights}/packs/${code}.bin`, pack = readFileSync(existsSync(smaller) ? smaller : `packs/dist/${code}.bin`), own = `${sights}/${code}.bin`
  return existsSync(own) && !apart.includes(code) ? new Uint8Array(joined(pack, readFileSync(own))) : pack
}
await Promise.all([...packs.map((c) => [c, ""]), ...apart.map((c) => [`${c}-sights`, `${sights}/apart/${c}.bin`]), ...["words", "index", "rare"].map((f) => [f, `${sights}/${f}.bin`]), ["router", "packs/router/dist/router.bin"], ["cities", join(out, "cities.bin")], ...data.map((f) => [`world-${f}`, join(world, f)]), ...map.data.map((f) => [`reverse-${f}`, join(reverse, f)])].map(async ([name, path]) => {
  const bytes = path ? readFileSync(path) : country(name)
  const [br, gz] = await Promise.all([brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }), zip(bytes, { level: 9 })])
  writeFileSync(join(out, "files/br", `${name}.bin`), br)
  writeFileSync(join(out, "files/gz", `${name}.bin`), gz)
  sizes[name] = { raw: bytes.length, br: br.length, gz: gz.length }
}))
for (const f of wasm) copyFileSync(join(world, f), join(out, "files/wasm", f))
copyFileSync(join(world, "index.js"), join(out, "world.js"))
for (const f of map.wasm) copyFileSync(join(reverse, f), join(out, "files/wasm", f))
copyFileSync(join(reverse, "index.js"), join(out, "reverse.js"))

const temporary = mkdtempSync("/tmp/join-")
/** Bun can't leave out a file that sits next to the one it writes, so in the source it's called geocodelm/<name>. */
function bundle(name: string, source: string) {
  const entry = join(temporary, name.replace(/js$/, "ts"))
  writeFileSync(entry, source)
  execFileSync("bun", ["build", entry, "--target=browser", "--format=esm", "--minify", ...["geocodelm/*", "*.wasm", "node:*", "cloudflare:*"].map((e) => `--external=${e}`), `--outfile=${join(out, name)}`], { stdio: ["ignore", "ignore", "inherit"] })
  writeFileSync(join(out, name), readFileSync(join(out, name), "utf8").replace(/(["'`])geocodelm\/([\w./-]+)\1/g, '"./$2"'))
}
const base = `import { connect } from "${here}/geocoder.ts"\nimport { connectReverse } from "${here}/reverse.ts"\nimport { pathOf, pick, read, unpack } from "${here}/files.ts"\nconst packs = ${JSON.stringify(packs.join(" "))}.split(" ")\nconst apart = ${JSON.stringify(apart)}\n`
// Vite and webpack only take along files whose whole \`new URL("...", import.meta.url)\` is written out.
const at = (name: string) => `new URL("./files/${name}", import.meta.url)`
const listed = (of: string, data: string[], wasm: string[]) => [...data.map((f) => `  ${JSON.stringify(f)}: ${both(`${of}-${f}`)},`), ...wasm.map((f) => `  ${JSON.stringify(f)}: () => plain(${at(`wasm/${f}`)}),`)].join("\n")
const both = (name: string) => `() => read(pick(${at(`br/${name}.bin`)}, ${at(`gz/${name}.bin`)}))`
bundle("index.js", `${base}
const from: Record<string, () => Promise<ArrayBuffer>> = {\n${[...packs, ...apart.map((c) => `${c}-sights`)].map((c) => `  "${c}": ${both(c)},`).join("\n")}\n}
const plain = async (url: URL) => {
  if (url.protocol !== "file:") { const r = await fetch(url); if (!r.ok) throw new Error(url + " answered " + r.status); return r.arrayBuffer() }
  const { readFile } = await import("node:fs/promises")
  return new Uint8Array(await readFile(url)).buffer
}
type Parts = Record<string, () => Promise<ArrayBuffer>>
const all = async (of: Parts) => Object.fromEntries(await Promise.all(Object.entries(of).map(async ([name, load]) => [name, await load()])))
const world: Parts = {\n${listed("world", data, wasm)}\n}
const map: Parts = {\n${listed("reverse", map.data, map.wasm)}\n}
const joined = connect({
  router: ${both("router")},
  cities: ${both("cities")},
  words: ${both("words")},
  index: ${both("index")},
  rare: ${both("rare")},
  apart: (country) => from[country + "-sights"]?.(),
  pack: (country) => from[country]?.(),
  world: async () => {
    const [{ create }, files] = await Promise.all([import("geocodelm/world.js"), all(world)])
    return create(files)
  },
})
export const { geocode } = joined
export const reverseGeocode = connectReverse(async () => {
  const [{ create }, files] = await Promise.all([import("geocodelm/reverse.js"), all(map)])
  return create(files)
})
/** Only for this repo's scorers: every file loaded, and no promises. */
export const open = () => joined.open(packs)`)
bundle("worker.js", `import { env, waitUntil } from "cloudflare:workers"
${[...wasm, ...map.wasm].map((f, i) => `import wasm${i} from "geocodelm/files/wasm/${f}"`).join("\n")}
${base}
const HELP = "geocodelm finds its files through GEOCODELM: an assets binding for geocodelm/files, or a variable with the address they are at"
async function load(name: string) {
  const from = env.GEOCODELM
  if (!from) throw new Error(HELP)
  const path = pathOf(name)
  // "/geocodelm/" is a folder among the assets the Worker has already.
  const response = typeof from !== "string" ? from.fetch(new URL(path, "http://geocodelm/")) : from.startsWith("/") ? env.ASSETS.fetch(new URL(from.replace(/\\/?$/, "/") + path, "http://geocodelm/")) : fetch(new URL(path, from.replace(/\\/?$/, "/")))
  return unpack(await response, path)
}
/** Other requests may be waiting for the same file, so a load outlives the request that started it. */
const kept = <T>(loading: Promise<T>) => (waitUntil(loading.catch(() => {})), loading)
const all = async (of: string, names: string[]) => Object.fromEntries(await Promise.all(names.map(async (name) => [name, await load(of + "-" + name)])))
export const { geocode } = connect({
  router: () => kept(load("router")),
  cities: () => kept(load("cities")),
  words: () => kept(load("words")),
  index: () => kept(load("index")),
  rare: () => kept(load("rare")),
  apart: (country) => (apart.includes(country) ? kept(load(country + "-sights")) : undefined),
  pack: (country) => (packs.includes(country) ? kept(load(country)) : undefined),
  world: () => kept((async () => {
    const [{ create }, files] = await Promise.all([import("geocodelm/world.js"), all("world", ${JSON.stringify(data)})])
    return create({ ...files, ${wasm.map((f, i) => `${JSON.stringify(f)}: wasm${i}`).join(", ")} })
  })()),
}, 45e6) // a Worker is stopped at 128 MB, reverseGeocode() takes about 60 of them, and opening three packs at once needs room too
export const reverseGeocode = connectReverse(() => kept((async () => {
  const [{ create }, files] = await Promise.all([import("geocodelm/reverse.js"), all("reverse", ${JSON.stringify(map.data)})])
  return create({ ...files, ${map.wasm.map((f, i) => `${JSON.stringify(f)}: wasm${wasm.length + i}`).join(", ")} })
})()))`)
writeFileSync(join(out, "index.d.ts"), readFileSync(join(here, "types.d.ts"), "utf8"))
writeFileSync(join(out, "package.json"), `${JSON.stringify({ name: "geocodelm", type: "module", types: "./index.d.ts", exports: { ".": { types: "./index.d.ts", workerd: "./worker.js", default: "./index.js" }, "./files/*": "./files/*" }, sideEffects: false }, null, 2)}\n`)
writeFileSync(join(out, "sizes.json"), JSON.stringify(sizes))
const sum = (of: string[], as: "raw" | "br" | "gz") => of.reduce((s, n) => s + sizes[n].valueOf()[as], 0)
const code = (name: string) => execFileSync("brotli", ["-q", "11", "-c", join(out, name)]).length
console.log(`${packs.length} packs: ${sum(packs, "br")} bytes as brotli, ${sum(packs, "gz")} as gzip, ${sum(packs, "raw")} unpacked. Over 1,000,000: ${packs.filter((c) => sizes[c].br > 1e6).length} as brotli, ${packs.filter((c) => sizes[c].gz > 1e6).join(" ") || "none"} as gzip`)
console.log(`router ${sizes.router.br} / ${sizes.router.gz}, cities ${sizes.cities.br} / ${sizes.cities.gz}, sights' index ${sizes.index.br} / ${sizes.index.gz}, rare ${sizes.rare.br} / ${sizes.rare.gz}, words ${sizes.words.br} / ${sizes.words.gz}, ${apart.map((c) => `${c}'s sights ${sizes[`${c}-sights`].br} / ${sizes[`${c}-sights`].gz}`).join(", ")}, world data ${sum(data.map((f) => `world-${f}`), "br")} / ${sum(data.map((f) => `world-${f}`), "gz")}, after brotli index.js ${code("index.js")}, worker.js ${code("worker.js")}, world.js ${code("world.js")}`)
