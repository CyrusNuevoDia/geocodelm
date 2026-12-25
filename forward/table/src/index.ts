import { create, type Files } from "./geocoder.ts"

export { create }
const NAMES = ["names.txt", "places.bin", "aliases.txt", "sounds.txt", "kernel.wasm"]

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
