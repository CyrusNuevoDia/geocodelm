import { build } from "esbuild"
import { resolve } from "node:path"
import { readFileSync } from "node:fs"

const source = resolve("evals/streets/on-demand")
const portable = resolve(source, "portable.mjs")
await build({
  entryPoints: [resolve(source, process.argv[3] ?? "client.mjs")],
  outfile: process.argv[2],
  platform: "browser", target: "es2022", format: "esm", bundle: true, minify: true,
  inject: [resolve(source, "buffer.mjs")],
  alias: { "node:path": portable, "node:worker_threads": portable, "node:zlib": portable },
  define: { "process.env.STREETS": "undefined" },
  plugins: [{
    name: "remote-only",
    setup(build) {
      // Remote I/O supplies the reader's virtual filesystem.
      build.onResolve({ filter: /^node:fs$/ }, () => ({ path: "fs", namespace: "empty" }))
      build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "export {}" }))
      build.onLoad({ filter: /(gps|place)-tree\.mjs$/ }, ({ path }) => {
        const tree = path.endsWith("gps-tree.mjs") ? "v6/reader/gps.br" : "v8/reader/places.br"
        const data = readFileSync("datasets/" + tree).toString("base64")
        return { contents: `import { brotliDecompressSync } from "./portable.mjs"
          export const tree = brotliDecompressSync(Buffer.from("${data}", "base64"))` }
      })
    },
  }],
})
