// node cloud/try/say.ts <package folder | module.ts> : reads searches from standard input, one a line, with an optional " | CC" for the country, and prints what geocode() says.
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
const { geocode } = await import(pathToFileURL(resolve(process.argv[2], process.argv[2].endsWith(".ts") ? "" : "dist/index.js")).href)
const lines = (await Array.fromAsync(process.stdin)).join("").trim().split("\n")
for (const line of lines) {
  const [text, country] = line.split(" | ")
  const start = performance.now(), p = await geocode(text, country ? { country } : undefined).catch((e: Error) => e)
  console.log(`${line.slice(0, 60)}  ->  ${p instanceof Error ? p : p ? `${p.name}, ${p.region}, ${p.country} (${p.lat}, ${p.lng}) ${p.confidence}` : "null"}  ${(performance.now() - start).toFixed(0)} ms`)
}
