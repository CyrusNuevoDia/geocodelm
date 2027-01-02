export const baseURL = "https://data.geocodelm.cyrusnewday.com/"

export class MapUnavailable extends Error {}

export function httpBucket(base = baseURL) {
  return {
    async get(key, { range } = {}) {
      const filename = key.split("/").at(-1)
      const url = new URL(key, base)
      const headers = {}
      if (range) headers.Range = `bytes=${range.offset}-${range.offset + range.length - 1}`
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) })
        .catch(cause => { throw new MapUnavailable("Map request failed", { cause }) })
      if (!range && response.status === 200) return response
      if (range && response.status === 206 &&
          response.headers.get("content-range")?.startsWith(headers.Range.replace("=", " ") + "/") &&
          Number(response.headers.get("content-length")) === range.length) {
        return { range, arrayBuffer: () => response.arrayBuffer() }
      }
      // Never consume a full archive part when a proxy has ignored Range.
      await response.body?.cancel()
      throw new MapUnavailable(`Unexpected HTTP ${response.status} for ${filename} (${headers.Range ?? "whole file"})`)
    },
  }
}
