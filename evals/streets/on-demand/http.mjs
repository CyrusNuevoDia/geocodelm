export const baseURL = "https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1/"

// The reader addresses the original multipart archive. Its on-disk snapshot
// identifier is internal. Only the layout version appears in public paths.
export function httpBucket(base = baseURL) {
  return {
    async get(key, { range } = {}) {
      const filename = key.split("/").at(-1)
      const url = new URL("houses/" + filename, base)
      const headers = { "Accept-Encoding": "identity" }
      if (range) headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) })
      if (!range && response.status === 200) return response
      if (range && response.status === 206 &&
          response.headers.get("content-range")?.startsWith(headers.Range.replace("=", " ") + "/") &&
          Number(response.headers.get("content-length")) === range.length) {
        return { range, arrayBuffer: () => response.arrayBuffer() }
      }
      // Never consume a full archive part when a proxy has ignored Range.
      await response.body?.cancel()
      throw Error(`Unexpected HTTP ${response.status} for ${filename} (${headers.Range ?? "whole file"})`)
    },
  }
}
