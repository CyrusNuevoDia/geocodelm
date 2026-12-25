// The package without a model, with a store of villages behind it. table.sh bundles it.
import { ask } from "../../both/src/elsewhere.ts"
import { everyday } from "../../both/src/everyday.ts"
import { open as openVillages } from "../../places/reader.ts"
import { create as createTable, type Files, type Hit } from "../../table/src/geocoder.ts"

const NAMES = ["names.txt", "places.bin", "aliases.txt", "sounds.txt", "kernel.wasm", "villages.bin"]
/** Below this confidence of the table the villages are asked, and their answers count half, as in forward/both. */
const DOUBT = 0.1
const TRUST = 0.5

export async function create(files: Files) {
  const packed = new Uint8Array(files["places.bin"] as ArrayBuffer)
  const regions = new TextDecoder().decode(packed.subarray(20, 20 + new Uint32Array(packed.slice(0, 20).buffer)[3]))
  const names = new Map(regions.split("\n").map((line) => { const [country, code, name] = line.split("\t"); return [`${country}.${code}`, name] }))
  const villages = openVillages(new Uint8Array(files["villages.bin"] as ArrayBuffer))
  const table = await createTable(files)
  return {
    ...table,
    forward(text: string): Hit | null {
      const hit = table.forward(text)
      if ((hit && hit.confidence >= DOUBT) || everyday(text).includes(1)) return hit
      const found = ask(villages.find, text, (code) => names.get(code))
      return found ? { lat: found.lat, lng: found.lng, name: found.name, region: names.get(found.region) ?? "", country: found.country, confidence: found.sure * TRUST } : hit
    },
  }
}

/** Reads the data files that sit next to this module. In a Worker, pass them to `create` instead, with kernel.wasm as an imported module. */
export async function open() {
  const load = async (name: string): Promise<ArrayBuffer> => {
    const url = new URL(name, import.meta.url)
    if (url.protocol !== "file:") return (await fetch(url)).arrayBuffer()
    const { readFile } = await import("node:fs/promises")
    const bytes = await readFile(url)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
  }
  return create(Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, await load(name)] as const))) as Files)
}
