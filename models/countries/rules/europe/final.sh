#!/bin/sh
# sh models/countries/rules/europe/final.sh
# Puts the packs that make.sh built and scored into models/countries/dist and checks their sizes.
set -e
for c in $(node -e 'import("./models/countries/rules/europe/countries.ts").then((m) => console.log(m.OWN.join(" ")))'); do
  cp datasets/packs/europe/dist/$c.bin models/countries/dist/$c.bin
  cmp datasets/packs/europe/dist/$c.bin models/countries/dist/$c.bin
done
node -e '
const { brotliCompressSync, constants } = require("node:zlib"), { readFileSync } = require("node:fs")
import("./models/countries/rules/europe/countries.ts").then(({ OWN }) => {
  const sizes = OWN.map((c) => [c, brotliCompressSync(readFileSync(`models/countries/dist/${c}.bin`), { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 } }).length])
  console.log(`${sizes.length} packs, ${sizes.reduce((sum, [, n]) => sum + n, 0)} bytes, over a million: ${sizes.filter(([, n]) => n > 1e6).join(" ") || "none"}, largest ${Math.max(...sizes.map(([, n]) => n))}`)
})'
