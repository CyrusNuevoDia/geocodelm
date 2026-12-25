// Reads the files of a built package. Each comes packed twice, in br/ and gz/, because hosts don't compress .bin files by themselves, and
// Chromium's DecompressionStream has no brotli. The folder says how a file is packed and its name doesn't: some servers unpack .gz on the way.
let format: "br" | "gz" | undefined
/** Asked on the first load and not before: a Worker refuses to make streams while it starts. */
function packedAs() {
  if (format) return format
  try {
    new DecompressionStream("brotli" as CompressionFormat)
    return (format = "br")
  } catch {
    return (format = "gz")
  }
}
/** Where a file is, below the folder files/. */
export const pathOf = (name: string) => `${packedAs()}/${name}.bin`
export const pick = <T>(br: T, gz: T) => (packedAs() === "br" ? br : gz)

export async function unpack(response: Response, name: string | URL) {
  if (!response.ok) throw new Error(`${name} answered ${response.status}`)
  return new Response(response.body!.pipeThrough(new DecompressionStream((packedAs() === "br" ? "brotli" : "gzip") as CompressionFormat))).arrayBuffer()
}

export async function read(url: URL) {
  if (url.protocol !== "file:") return unpack(await fetch(url), url)
  const { readFile } = await import("node:fs/promises")
  return unpack(new Response(await readFile(url)), url)
}
