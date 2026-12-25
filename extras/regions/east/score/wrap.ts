// node extras/regions/east/score/wrap.ts <forward package> <name of a .bin>   ->   extras/regions/east/work/<name>/dist/index.js
//
// Makes a package of the two together, for the scorers in bench/, which want a folder with dist/index.js.
import { mkdirSync, writeFileSync } from "node:fs"

const [dir, name] = process.argv.slice(2)
const root = new URL("../../../../", import.meta.url).pathname
const dist = `${root}extras/regions/east/work/${name}/dist/`
mkdirSync(dist, { recursive: true })
writeFileSync(`${dist}index.js`, `import { beside } from "${root}extras/regions/east/score/beside.ts"\nexport const open = () => beside("${root}${dir}", "${root}extras/regions/east/dist/${name}.bin")\n`)
