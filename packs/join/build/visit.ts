// node packs/join/build/visit.ts [built package] : what a visitor downloads and waits for.
//
// First in Chromium on a line of 20 Mbit/s with 20 ms of delay, a new browser context each time, three times each. Then the bytes that 50 searches
// need, counted in Node: countries drawn by population (countryInfo.txt), and one of our tuning searches from each.
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { brotliCompressSync, brotliDecompressSync } from "node:zlib"
import { connect } from "../geocoder.ts"

const dist = resolve(process.argv[2] ?? "packs/join/dist")
let sent = 0, files: string[] = []
const server = createServer(({ url }, response) => {
  const name = url!.slice(1)
  if (!name) return response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html>")
  let body = readFileSync(join(dist, name))
  files.push(name)
  const headers: Record<string, string> = { "content-type": name.endsWith("js") ? "text/javascript" : "application/octet-stream" }
  if (name.endsWith("js")) { body = brotliCompressSync(body); headers["content-encoding"] = "br" } // as every host does for code
  sent += body.length
  response.writeHead(200, headers).end(body)
}).listen(8790)

const { chromium } = createRequire("/usr/local/lib/node_modules/")("playwright")
const browser = await chromium.launch({ args: ["--no-sandbox"] })
const middle = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]
for (const [label, text, options] of [["the USA, country given", "Springfield, Illinois", { country: "US" }], ["Portugal, country given", "Lisboa", { country: "PT" }], ["Netherlands, country given", "Utrecht", { country: "NL" }], ["Japan, country given", "渋谷区", { country: "JP" }], ["China, country given", "南山区", { country: "CN" }], ["country not given, router sure", "Toulouse", {}], ["country not given, router unsure", "Florenz", {}]] as const) {
  const [first, later, bytes]: number[][] = [[], [], []]
  for (let i = 0; i < 3; i++) {
    const context = await browser.newContext(), page = await context.newPage()
    await page.goto("http://127.0.0.1:8790/")
    const line = await context.newCDPSession(page)
    await line.send("Network.enable")
    await line.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: 20e6 / 8, uploadThroughput: 5e6 / 8 })
    sent = 0; files = []
    const [a, b] = await page.evaluate(async ([text, options]: any) => {
      const start = performance.now()
      const { geocode } = await import("/index.js" as string)
      const hit = await geocode(text, options)
      if (!hit) throw Error("no answer")
      const first = performance.now() - start
      for (let i = 0; i < 20; i++) await geocode(text, options)
      return [first, (performance.now() - start - first) / 20]
    }, [text, options])
    first.push(a); later.push(b); bytes.push(sent)
    await context.close()
  }
  console.log(`${label.padEnd(36)} ${(bytes[0] / 1000).toFixed(0).padStart(5)} KB, first answer after ${middle(first).toFixed(0).padStart(5)} ms, the same again ${middle(later).toFixed(1)} ms, files ${files.filter((f) => f !== "index.js").map((f) => f.replace(/^files\/|\.bin$/g, "")).join(" ")}`)
}
await browser.close()
server.close()

const sizes: Record<string, { br: number; gz: number }> = JSON.parse(readFileSync(join(dist, "sizes.json"), "utf8"))
const people = readFileSync("data/geonames/countryInfo.txt", "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")).map((c) => [c[0], +c[7]] as const)
const rows = Map.groupBy(readFileSync("data/packs/router/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => r.set !== "blanks" && r.country), (r: any) => r.country)
const total = people.reduce((s, [c, n]) => s + (rows.has(c) ? n : 0), 0)
let seed = 11
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const drawn = () => { let at = random() * total; for (const [c, n] of people) if (rows.has(c) && (at -= n) < 0) return rows.get(c)![Math.floor(random() * rows.get(c)!.length)]; return drawn() }
const home = (name: string) => { const b = brotliDecompressSync(readFileSync(join(dist, "files/br", `${name}.bin`))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }
const world = await (await import(resolve("forward/final/2mb/dist/index.js"))).open()
const worldSize = Object.keys(sizes).filter((n) => n.startsWith("world-"))
const marks = [1, 10, 50], VISITS = 40
const seen = marks.map(() => [0, 0, 0, 0]), times: number[] = []
for (let v = 0; v < VISITS; v++) {
  const got = new Set<string>()
  const { geocode } = connect({
    ...Object.fromEntries((["router", "cities", "words", "index", "rare"] as const).map((n) => [n, async () => (got.add(n), home(n))])) as Record<"router" | "cities" | "words" | "index" | "rare", () => Promise<ArrayBuffer>>,
    pack: (c) => (sizes[c] ? (got.add(c), Promise.resolve(home(c))) : undefined),
    apart: (c) => (sizes[`${c}-sights`] ? (got.add(`${c}-sights`), Promise.resolve(home(`${c}-sights`))) : undefined),
    world: async () => (worldSize.forEach((n) => got.add(n)), world),
  })
  for (let i = 1; i <= 50; i++) {
    const text = drawn().query
    await geocode(text)
    if (v % 8 === 0) { const at = performance.now(); await geocode(text); times.push(performance.now() - at) }
    const m = marks.indexOf(i)
    if (m >= 0) { const list = [...got]; seen[m][0] += list.reduce((s, n) => s + sizes[n].br, 0); seen[m][1] += list.reduce((s, n) => s + sizes[n].gz, 0); seen[m][2] += list.filter((n) => /^[A-Z]{2}$/.test(n)).length; seen[m][3] += +got.has(worldSize[0]) }
  }
}
marks.forEach((m, i) => console.log(`after ${m} searches from everywhere: ${(seen[i][0] / VISITS / 1e6).toFixed(1)} MB as brotli, ${(seen[i][1] / VISITS / 1e6).toFixed(1)} as gzip, ${(seen[i][2] / VISITS).toFixed(1)} packs, world package in ${Math.round((100 * seen[i][3]) / VISITS)}% of visits (${VISITS} visits)`))
times.sort((a, b) => a - b)
console.log(`later answers with everything loaded, Node: median ${times[times.length >> 1].toFixed(1)} ms, 95% point ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms, most ${times.at(-1)!.toFixed(0)} ms`)
