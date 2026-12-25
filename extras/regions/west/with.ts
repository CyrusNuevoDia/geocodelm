// A forward package with this module beside it, for the scorers here and in bench/. Not shipped.
//   PACKAGE=forward/both/10mb WEST=100 [VILLAGES=4000] node extras/regions/test/score.ts extras/regions/west/with.ts
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fold } from "../../../forward/table/src/text.ts"
import { open as openVillages } from "../../../forward/places/reader.ts"
import { type Hit, open as openWest } from "./src/index.ts"

const root = resolve(import.meta.dirname, "../../..")
export async function open() {
  const forward = await (await import(resolve(root, process.env.PACKAGE ?? "forward/both/10mb", "dist/index.js"))).open()
  const size = process.env.WEST ?? "100"
  let ask = (text: string): Hit | null => forward.forward(text)
  if (process.env.VILLAGES) {
    // The village store as forward/both asks it, for packages built before it was in there.
    const store = openVillages(new Uint8Array(readFileSync(`${root}/data/villages/release-${process.env.VILLAGES}.bin`)))
    const { ask: askStore } = await import("../../../forward/both/src/elsewhere.ts")
    const { loadRegions } = await import("../../../bench/places.ts")
    const names = loadRegions()
    const alone = ask
    ask = (text) => {
      const hit = alone(text)
      const found = askStore(store.find, text, (code) => names.get(code))
      return found && found.sure > (hit?.confidence ?? 0) ? { ...found, region: names.get(found.region) ?? "", confidence: found.sure } : hit
    }
    void fold
  }
  if (size === "0") return { forward: ask }
  const west = openWest(new Uint8Array(readFileSync(resolve(root, `data/regions/west/west-${size}.bin`))))
  return { forward: (text: string) => west.settle(text, ask(text), ask), west }
}
