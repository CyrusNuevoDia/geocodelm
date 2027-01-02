export { brotliDecompressSync as unpack } from "./portable.mjs"
import { blocks, decode, readBlock } from "./forward.mjs"
import { httpBucket, MapUnavailable } from "./http.mjs"

// One block covers all numbers on a named street in a city. Never run
// the broad search on a keystroke.
export function createPicker() {
  const bucket = httpBucket()
  const download = async (key, range) => (await bucket.get(key, { range })).arrayBuffer()
  let last, pending
  return blocks(async (id, city) => {
    if (id === last) return decode(await pending, city)
    last = id
    pending = readBlock(download, id).catch(error => {
      if (id === last) last = undefined
      if (error instanceof MapUnavailable) return Buffer.alloc(0)
      throw error
    })
    return decode(await pending, city)
  })
}
