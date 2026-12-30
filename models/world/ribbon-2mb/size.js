import fs from "node:fs"
import { brotliCompressSync as br, constants as c } from "node:zlib"
let n = 0
for (const f of fs.readdirSync("dist")) {
  const b = fs.readFileSync("dist/" + f)
  const l = br(b, {
    params: {
      [c.BROTLI_PARAM_QUALITY]: 11,
      [c.BROTLI_PARAM_LGWIN]: 24,
      [c.BROTLI_PARAM_SIZE_HINT]: b.length,
    },
  }).length
  console.log(f, l)
  n += l
}
console.log(n)
if (n > 2_000_000) throw Error("World model and runtime exceed 2,000,000 Brotli bytes")
