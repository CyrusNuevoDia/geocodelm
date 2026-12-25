import { open as openEast, type Answer, type Regions } from "./east/src/index.ts"
import { open as openWest } from "./west/src/index.ts"

export type { Answer, Regions }

/** `bytes` is dist/small.bin or dist/large.bin, unpacked: the length of the eastern half in four bytes, that half, and the western one. */
export function open(bytes: Uint8Array): Regions {
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  const halves = [size && openEast(bytes.subarray(4, 4 + size)), bytes.length > 4 + size && openWest(bytes.subarray(4 + size))].filter((h) => !!h) as Regions[]
  return {
    read: (text) => halves.flatMap((h) => h.read(text)).sort((a, b) => b.confidence - a.confidence),
    rewrite: (text) => [...new Set(halves.flatMap((h) => h.rewrite(text)))],
  }
}
