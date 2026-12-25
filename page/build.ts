// node page/build.ts <built package> <reverse package> <out dir>   Makes the page's files. The built package must come from packs/join/build/build.ts.
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { gzipSync } from "node:zlib"

const [dist, reverse, out] = process.argv.slice(2).map((p) => resolve(p))
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/files`, { recursive: true })
const save = (name: string, packed: Buffer) => writeFileSync(`${out}/files/${name}.txt`, packed.toString("base64"))
const names = readdirSync(`${dist}/files/gz`).filter((f) => !f.startsWith("reverse-")).map((f) => f.slice(0, -4))
for (const name of names) save(name, readFileSync(`${dist}/files/gz/${name}.bin`))
const isData = (f: string) => /\.(bin|txt|json)$/.test(f), isWasm = (f: string) => f.endsWith(".wasm")
const world = resolve("forward/final/2mb/dist"), [mapFiles, worldFiles] = [readdirSync(reverse), readdirSync(world)]
for (const f of mapFiles.filter(isData)) save(`reverse-${f}`, gzipSync(readFileSync(`${reverse}/${f}`), { level: 9 }))
for (const [folder, files] of [[world, worldFiles], [reverse, mapFiles]] as const) for (const f of files.filter(isWasm)) copyFileSync(`${folder}/${f}`, `${out}/files/${f}`)

const define = {
  PACKS: names.filter((n) => /^[A-Z]{2}$/.test(n)).join(" "),
  APART: names.filter((n) => n.endsWith("-sights")).map((n) => n.slice(0, 2)).join(" "),
  WORLD: worldFiles.filter(isData), WORLD_WASM: worldFiles.filter(isWasm),
  MAP: mapFiles.filter(isData), MAP_WASM: mapFiles.filter(isWasm),
}
const entry = `${import.meta.dirname}/.package.ts`
writeFileSync(entry, readFileSync(`${import.meta.dirname}/package.ts`, "utf8").replace("geocodelm-page/reverse", `${reverse}/index.js`))
try {
  execFileSync("bun", ["build", entry, "--target=browser", "--format=esm", ...Object.entries(define).map(([k, v]) => `--define=${k}=${JSON.stringify(v)}`), `--outfile=${out}/geocodelm.js`], { stdio: ["ignore", "ignore", "inherit"] })
} finally {
  rmSync(entry)
}
const all = readdirSync(`${out}/files`)
console.log(`${all.length} files, ${(all.reduce((s, f) => s + readFileSync(`${out}/files/${f}`).length, 0) / 1e6).toFixed(1)} MB as text`)
