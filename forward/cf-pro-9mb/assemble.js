import fs from "node:fs"
import { buildPostal } from "./postal-build.js"
const parts = [fs.readFileSync("core.bin"), fs.readFileSync("sights.bin"), buildPostal()]
const lens = Buffer.alloc(8)
lens.writeUInt32LE(parts[0].length)
lens.writeUInt32LE(parts[1].length, 4)
fs.writeFileSync("dist/model.bin", Buffer.concat([lens, ...parts]))
