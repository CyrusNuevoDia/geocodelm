// open() for extras/text/test/score.ts and other tools here: this module around the package in $PACKAGE. Not shipped.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { read } from "./build/files.ts"

const folder = resolve(process.env.PACKAGE ?? "data/text/package")
export const asked = { count: 0 }
export async function open() {
  const { create } = await import(process.env.BUILT ? resolve(process.env.BUILT) : "./src/index.ts")
  const forward = await (await import(`${folder}/dist/index.js`)).open()
  // $AREAS is extras/areas' areas.bin.
  const areas = process.env.AREAS && (await import("../areas/src/index.ts")).openAreas(new Uint8Array(readFileSync(process.env.AREAS)).buffer)
  return create({ forward: (text: string) => (asked.count++, forward.forward(text)) }, read(folder), areas)
}
