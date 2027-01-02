export { MapUnavailable } from "./http.mjs"
import { httpBucket } from "./http.mjs"
export { brotliDecompressSync as unpack } from "./portable.mjs"
import { remote } from "./remote.mjs"

async function verified(digest, download) {
  const bytes = await download()
  const hash = await crypto.subtle.digest("SHA-256", bytes)
  if (Buffer.from(hash).toString("hex") !== digest) throw Error("Incorrect map data for " + digest)
  return Buffer.from(bytes)
}

export function createReader() {
  // The synchronous scorer retries after page faults. Keep each query’s pinned
  // pages isolated without depending on Node’s AsyncLocalStorage in a browser.
  let current
  let tail = Promise.resolve()
  const context = {
    getStore: () => current,
    run(state, lookup, ...args) {
      const work = tail.then(() => {
        current = state
        return lookup(...args)
      })
      tail = work.then(release, release)
      return work
    },
  }
  function release() { current = undefined }
  return remote({ bucket: httpBucket(), context, verified })
}
