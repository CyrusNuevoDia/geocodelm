// node packs/join/build/cdn-export.ts <dist-dir> <out-dir>
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { brotliDecompressSync, gunzipSync } from "node:zlib"

if (process.argv.length !== 4) throw new Error("Usage: node cdn-export.ts <dist-dir> <out-dir>")
const dist = resolve(process.argv[2])
const out = resolve(process.argv[3])
const manifest = join(dist, "manifest.json")
type Asset = { raw: number; br: number; gz: number; sha256: string }
const { files, wasm }: { files: Record<string, Asset>; wasm: string[] } = JSON.parse(readFileSync(manifest, "utf8"))

mkdirSync(out, { recursive: true })
if (readdirSync(out).length) throw new Error("Choose an empty output directory to avoid mixing builds")
for (const dir of ["br", "gz", "wasm"]) mkdirSync(join(out, dir))
for (const name of [...Object.keys(files), ...wasm]) {
  if (!/^[\w-][\w.-]*$/.test(name)) throw new Error("Invalid asset name: " + name)
}
for (const [name, expected] of Object.entries(files)) {
  const file = name + ".bin"
  const br = readFileSync(join(dist, "files/br", file))
  const gz = readFileSync(join(dist, "files/gz", file))
  // The npm package contains only compressed streams. Both must decode to the manifest's bytes.
  const raw = brotliDecompressSync(br)
  if (br.length !== expected.br || gz.length !== expected.gz || raw.length !== expected.raw ||
      createHash("sha256").update(raw).digest("hex") !== expected.sha256 || !gunzipSync(gz).equals(raw)) {
    throw new Error("Invalid asset: " + file)
  }
  writeFileSync(join(out, file), raw)
  writeFileSync(join(out, "br", file), br)
  writeFileSync(join(out, "gz", file), gz)
}
for (const file of wasm) copyFileSync(join(dist, "files/wasm", file), join(out, "wasm", file))
copyFileSync(manifest, join(out, "manifest.json"))
// Opaque streams are decoded by the SDK. An HTTP Content-Encoding would decode them twice.
writeFileSync(join(out, "_headers"), `/*.bin
  Content-Type: application/octet-stream
  Cache-Control: public, max-age=3600, stale-while-revalidate=86400
/wasm/*
  Content-Type: application/wasm
  Cache-Control: public, max-age=3600, stale-while-revalidate=86400
/manifest.json
  Cache-Control: public, max-age=300, must-revalidate
`)
console.log(`CDN export: ${Object.keys(files).length} verified raw/br/gz sets and ${wasm.length} WASM modules in ${out}`)
