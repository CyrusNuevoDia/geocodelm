// node apps/web/look.mjs datasets/page/shots
import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join } from "node:path"
import { launch } from "./browser.mjs"
import { serve } from "./serve.ts"

const out = process.argv[2] ?? "datasets/page/shots"
await mkdir(out, { recursive: true })
const browser = await launch()
const server = serve(0)
try {
  await once(server, "listening")
  const origin = "http://127.0.0.1:" + server.address().port
  await verifyHow(new URL("./", import.meta.url), 375, "light", "file://")
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [375, "light"]]) {
    await verifyHow(new URL(origin), width, scheme)
  }
  await verifyBuiltSite()
} finally {
  await browser.close()
  server.close()
}

async function verifyMascot(page) {
  const button = page.locator("#mascot")
  assert.equal(await button.getAttribute("data-mood"), "idle")
  const fox = button.locator("img")
  assert(await fox.isVisible())
  const box = await fox.boundingBox()
  assert(box && box.width >= 72 && box.height >= 72 && box.y > 0 && box.x >= 0 && box.x + box.width <= page.viewportSize().width)
  assert(await fox.evaluate(node => node.naturalWidth > 0 && node.naturalHeight > 0))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),0)
  await button.click()
  assert.equal(await button.getAttribute("data-mood"), "happy")
  const animations = await button.evaluate(node => node.getAnimations({subtree:true}).map(a => a.animationName))
  assert(animations.includes("hop") && animations.includes("ping"))
}

async function verifyOverview(page, width) {
  const overview = page.locator("#overview")
  assert.equal(await overview.locator("button[aria-pressed=true]").innerText(), "Composite")
  assert.doesNotMatch(await page.locator("body").innerText(), /(?:street|house)[ -]level|street geocoding|9–90×/i)
  assert.match(await overview.locator(".disk").innerText(), /R2 bucket.*local indexes/s)
  assert.deepEqual(await overview.locator("#on-demand tbody td").allTextContents(), [
    "34 ms", "200 ms", "99.04%", "35 ms", "119 ms", "99.55%",
  ])
  assert.deepEqual(await overview.getByRole("heading", { level: 2 }).allTextContents(), ["33%–93% smaller", "On demand", "Local speed vs. accuracy"])
  assert.deepEqual(await overview.locator(".disk li strong").allTextContents(), ["7.23 GB", "10.79 GB", "15.72 GB", "106.91 GB"])
  const bars = await overview.locator(".disk li i").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width))
  for (const [i, size] of [7.23, 10.79, 15.72, 106.91].entries()) {
    assert(Math.abs(bars[i] / bars[3] - size / 106.91) < 0.001)
  }
  const first = overview.locator("#series tbody tr").first()
  assert.match(await first.innerText(), /99\.29%\s+3\.23 ms/)
  for (const [name, score, lastTick, capillaryTime] of [
    ["Text", "99.04%", 32, "29.29 ms"],
    ["GPS", "99.55%", 8, "5.15 ms"],
    ["Composite", "99.29%", 32, "17.22 ms"],
  ]) {
    await overview.getByRole("button", { name, exact: true }).click()
    assert.equal(await first.locator("td").first().innerText(), score)
    const ticks = await overview.locator(".grid-x").allTextContents()
    assert.equal(Number(ticks.at(-1)), lastTick)
    assert.deepEqual(ticks.map(Number), ticks.map((_, i) => 2 ** (i + 1)))
    const markers = overview.locator(".plane .marker")
    assert.equal(await markers.count(), 4)
    assert.deepEqual(await overview.locator("#series tbody th").allTextContents(), ["geocodelm", "Capillary", "Tachyon", "Photon"])
    assert.equal(await markers.locator("b").innerText(), "geocodelm")
    const capillary = overview.locator("#series tbody tr").filter({ hasText: "Capillary" })
    assert.equal(await capillary.locator("td").last().innerText(), capillaryTime)
    const image = name === "Composite" ? "composite.svg" : "directions.svg"
    const svg = await readFile(new URL("../../evals/streets/" + image, import.meta.url), "utf8")
    const labels = await page.evaluate(source => {
      const chart = new DOMParser().parseFromString(source, "image/svg+xml")
      return [...chart.querySelectorAll("text")].map(label => label.textContent).join(" ")
    }, svg)
    for (const row of await overview.locator("#series tbody tr").all()) {
      const values = (await row.locator("th, td").allTextContents()).join(" ")
      assert.ok(labels.includes(values), image + " is missing " + values)
    }
    const positions = await markers.evaluateAll(points => points.map(point => point.getBoundingClientRect().x))
    const times = (await overview.locator("#series tbody td:last-child").allTextContents()).map(parseFloat)
    const order = values => values.map((_, i) => i).sort((a, b) => values[a] - values[b])
    assert.deepEqual(order(positions), order(times))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
}

async function verifyLaunch(origin, width) {
  const reduced = width === 320
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: reduced ? "reduce" : "no-preference" })
  const requests = [], errors = []
  page.on("pageerror", e => errors.push(e.stack))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("response", r => { if (!r.ok()) errors.push(r.status() + " " + r.url()) })
  page.on("request", r => requests.push(r.url()))
  try {
    await page.goto(origin)
    await page.getByText("Asia/Tokyo").waitFor({ timeout: 8000 })
    assert.equal(await page.locator(".status").innerText(), "City demo · Ready offline")
    assert.deepEqual(await page.locator("#proof strong").allTextContents(), ["98 KB", "20 KB", "1 GET"])
    assert.doesNotMatch(await page.locator("#proof").innerText(), /We tested the 5 MB reverse map|See the tests/)
    assert.equal(await page.getByRole("heading", { name: /Try a lookup/ }).count(), 0)
    assert.equal(await page.locator("#benchmarks + #install:last-child h2").innerText(), "Add it to your app.")
    assert.equal(await page.locator("#command").innerText(), "bash scripts/restore-dataset.sh reader")
    assert.match(await page.locator("#example").innerText(), /10 Downing Street, London.*reverseGeocode/s)
    assert.equal(await page.locator('meta[property="og:image"]').getAttribute("content"), "https://cyrusnuevodia.github.io/geocodelm/share.png")
    assert.equal((await page.request.get(origin + "/share.png")).headers()["content-type"], "image/png")
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert(await page.evaluate(async () => {
      const faces = await document.fonts.load('800 24px "Bricolage Grotesque"')
      return faces.length > 0 && document.querySelector(".pip img").naturalWidth > 0
    }))
    const film = page.locator(".hero video")
    assert(await film.isVisible())
    assert(await film.evaluate(v => v.muted && v.controls && v.playsInline))
    if (reduced) {
      assert(await film.evaluate(v => v.paused && v.poster.endsWith("/share.png")))
      assert(!requests.some(url => url.endsWith(".mp4")), "Reduced motion should wait for playback")
      await film.evaluate(v => v.play())
    }
    await page.waitForFunction(() => document.querySelector("video").currentTime > 0, null, { timeout: 6000 })
    await film.evaluate(v => v.pause())
    const demo = page.locator(".lookup")
    assert.equal(await demo.locator("[aria-pressed=true]").innerText(), "Address → GPS")
    assert.match(await demo.innerText(), /Chiyoda[\s\S]*35\.\d+, 139\.\d+/)
    assert.equal(await page.locator("nav a[href='benchmarks.html']").isVisible(), true)
    assert.match(await page.locator("#result").innerText(), /Area centre/)
    await page.screenshot({ path: join(out, width + "-launch.png"), fullPage: true })
    await page.locator(".primary").click()
    assert.equal(new URL(page.url()).hash, "#install")
    await page.getByRole("button", { name: "Forward", exact: true }).click()
    assert.match(await page.locator("#example").innerText(), /geocode\("1-1 Chiyoda, Tokyo, Japan"\)/)
    await page.context().setOffline(true)
    const before = requests.length
    await verifyOverview(page, width)
    assert.equal(await page.locator("#see-results").getAttribute("href"), "benchmarks.html")
    await demo.getByRole("button", { name: "GPS → Place" }).click()
    await page.getByText("Asia/Tokyo", { exact: true }).waitFor({ timeout: 3000 })
    await page.locator("#point").fill("48.8566, 2.3522")
    await page.locator("#point").press("Enter")
    await page.getByText("Europe/Paris").waitFor({ timeout: 2000 })
    assert.match(await page.locator("#example").innerText(), /reverseGeocode\(48.8566, 2.3522\)/)
    await page.locator('[data-point^="-33."]').click()
    await page.getByText("Australia/Sydney").waitFor({ timeout: 2000 })
    await demo.getByRole("button", { name: "Address → GPS" }).click()
    await page.getByText(/-33\.\d+, 151\.\d+ · Australia\/Sydney/).waitFor({ timeout: 3000 })
    await page.getByLabel("Address or place").fill("Vancouver")
    await page.getByLabel("Address or place").press("Enter")
    await page.getByText(/49\.\d+, -123\.\d+ · America\/Vancouver/).waitFor({ timeout: 3000 })
    await page.locator("#point").fill("")
    await page.locator("#point").press("Enter")
    assert.match(await page.locator("#result").innerText(), /Enter an address or place/)
    await demo.getByRole("button", { name: "Paris" }).click()
    await page.getByText(/48\.\d+, 2\.\d+ · Europe\/Paris/).waitFor({ timeout: 3000 })
    await demo.getByRole("button", { name: "GPS → Place" }).click()
    await page.getByText("Europe/Paris", { exact: true }).waitFor({ timeout: 3000 })
    assert.match(await page.locator("#point").inputValue(), /^48\.\d+, 2\.\d+$/)
    await page.locator("#point").fill("91, 0")
    await page.locator("#point").press("Enter")
    assert.match(await page.locator("#result").innerText(), /Check your coordinates/)
    assert.deepEqual(requests.slice(before), [], "Offline lookup attempted a request")
    for (const [label, pkg] of [["Forward","forward"],["Autocomplete","autocomplete"],["Reverse","reverse"]]) {
      await page.getByRole("button", { name: label, exact: true }).click()
      assert.equal(await page.locator("#command").innerText(), "bun add @geocodelm/" + pkg)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    await page.getByRole("button", { name: "On demand", exact: true }).click()
    assert.equal(await page.locator("#command").innerText(), "bash scripts/restore-dataset.sh reader")
    assert(requests.every(url => url.startsWith(origin + "/") ||
      url.startsWith("https://fonts.googleapis.com/css2?family=Bricolage+Grotesque") ||
      url.startsWith("https://fonts.gstatic.com/s/bricolagegrotesque/")))
    assert.deepEqual(errors, [])
    console.log(width, "launch and offline place and GPS searches PASS")
  } finally {
    await page.close()
  }
}

async function verifyBenchmarks(origin, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" })
  const errors = [], requests = []
  page.on("pageerror", e => errors.push(e.stack))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("response", r => { if (!r.ok()) errors.push(r.status() + " " + r.url()) })
  page.on("request", r => requests.push(r.url()))
  const chart = page.locator("#house-chart")
  const checkWidth = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  try {
    await page.goto(origin + "/benchmarks.html#gps")
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await chart.locator("caption").textContent(), "First result · 6,000 GPS points")
    assert.equal(await chart.locator("tbody tr:first-child td").last().textContent(), "99.55%")
    assert.equal(await chart.locator("tr").filter({ hasText: "Photon" }).locator("td").first().textContent(), "73")
    assert(!requests.some(url => /\/(?:files\/|geocodelm\.js|launch\.mp4)/.test(url)))
    await page.context().setOffline(true)
    const before = requests.length
    await verifyOverview(page, width)
    await chart.getByRole("button", { name: "Address → GPS" }).click()
    assert.equal(await chart.locator("caption").textContent(), "First result · 4,363 addresses")
    assert.equal(await chart.locator("tbody tr:first-child td").last().textContent(), "99.04%")
    await checkWidth()
    await page.screenshot({ path: join(out, width + "-benchmarks.png"), fullPage: true })
    await page.locator("#snapshot").selectOption("published")
    assert.equal(await chart.locator("tbody tr").count(), 4)
    assert.equal(await chart.locator("tbody tr:first-child td").first().textContent(), "34")
    for (const summary of await page.locator("#comparison summary").all()) await summary.click()
    assert.deepEqual(await page.locator("#house-street tbody tr:first-child td").allTextContents(), ["97.48%", "99.52%"])
    assert.match(await page.locator("#resources").textContent(), /320 MiB.*4\.79 GiB/s)
    assert.match(await page.locator("#macos tbody tr:first-child").innerText(), /33,896\s+2\.95 ms/)
    assert.match(await page.locator("#macos tbody tr:last-child").innerText(), /Photon\s+342\s+28\.38 ms/)
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /4,329\s+4,358/)
    await chart.getByRole("button", { name: "GPS → Address" }).click()
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /5,985\s+5,997/)
    await page.locator("#snapshot").selectOption("geographic")
    assert.equal(await chart.locator("caption").textContent(), "First result · 147,159 GPS points")
    assert.equal(await chart.locator("tbody tr:first-child td").first().textContent(), "2,614")
    await page.locator("#snapshot").selectOption("noise")
    assert.equal(await chart.locator("tbody tr:first-child td").last().textContent(), "79.07%")
    await chart.getByRole("button", { name: "Address → GPS" }).click()
    assert.equal(await chart.locator("caption").textContent(), "First result · 146,810 addresses")
    await page.locator("#snapshot").selectOption("fresh")
    assert.equal(await chart.locator("tbody tr:first-child td").first().textContent(), "138,823")
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /26,998\s+27,237/)
    await page.locator("#snapshot").selectOption("january")
    assert.equal(await chart.locator("caption").textContent(), "First result · 1,635 addresses")
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /198\s+205/)
    await chart.getByRole("button", { name: "GPS → Address" }).click()
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /182\s+232/)
    await chart.getByRole("button", { name: "Address → GPS" }).click()
    await page.locator("#snapshot").selectOption("schools")
    assert.equal(await chart.locator("caption").textContent(), "First result · 91,163 addresses")
    assert.match(await page.locator("#house-counts tbody tr:first-child").innerText(), /32,677\s+34,171/)
    await checkWidth()
    assert.deepEqual(requests.slice(before), [], "Chart controls attempted a request")
    assert.deepEqual(errors, [])
    console.log(width, "benchmarks and disconnected chart controls PASS")
  } finally {
    await page.close()
  }
}

async function verifyBuiltSite() {
  // serve.ts reads the HTML and map from apps/web/, which would mask missing build outputs.
  const site = join(import.meta.dirname, "../../datasets/page/site")
  assert(!existsSync(join(site, "playground.html")))
  assert(existsSync(join(site, ".nojekyll")))
  const types = { ".css":"text/css", ".webp":"image/webp", ".mp4":"video/mp4", ".html": "text/html", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm" }
  const host = createServer(async (req, res) => {
    const path = req.url === "/" ? "/index.html" : req.url.split("?")[0]
    const body = /^\/(?:files\/)?[\w.-]+$/.test(path) && await readFile(join(site, path)).catch(() => null)
    if (!body) return res.writeHead(404).end()
    res.setHeader("Content-Type", types[extname(path)] ?? "application/octet-stream")
    res.end(body)
  })
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", e => errors.push(e.stack))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("response", r => { if (!r.ok()) errors.push(r.status() + " " + r.url()) })
  try {
    host.listen(0, "127.0.0.1")
    await once(host, "listening")
    const origin = "http://127.0.0.1:" + host.address().port
    for (const width of [320, 375, 768, 1440]) {
      await verifyLaunch(origin, width)
      await verifyBenchmarks(origin, width)
    }
    await verifyDemoCache(page, origin)
    await page.emulateMedia({ reducedMotion: "no-preference" })
    // Load the deployed asset as an independent SVG document without a tab favicon request.
    await page.evaluate(() => {
      const frame = document.createElement("iframe")
      frame.src = "mascot.svg"
      document.body.append(frame)
    })
    const art = page.frameLocator("iframe").locator("svg")
    assert(await art.evaluate(node => node.getBBox().width > 0 &&
      node.getAnimations({subtree:true}).some(a => a.effect.getTiming().iterations === Infinity)))
    assert.deepEqual(errors, [])
    await verifyHow(new URL(".", page.url()), 1440, "light", "built site")
    console.log("Built site and cached lookups PASS")
  } finally {
    await page.close()
    host.close()
  }
}

async function verifyDemoCache(page, origin) {
  const files = []
  page.on("request", request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith("/files/")) files.push(url.pathname.split("/").pop())
  })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto(origin)
  await page.locator(".lookup[data-ready=true]").waitFor()
  assert(files.length > 0)
  files.length = 0
  await page.reload()
  await page.getByText("Asia/Tokyo").waitFor()
  assert.deepEqual(files, [], "Cached reload fetched map files")
  const cities = await page.evaluate(async () => {
    const api = await import("./geocodelm.js?concurrent")
    api.setOffline(true)
    const clients = await Promise.all([api.loadDemo(), api.loadDemo()])
    return Promise.all(clients.map(async client => (await client.geocode("Tokyo"))?.name))
  })
  assert.deepEqual(cities, ["Tokyo", "Tokyo"])

  // Corrupt Cache API entry (truncated gzip) is evicted and automatically recovered from network
  const corruptCacheRecovery = await page.evaluate(async () => {
    const api = await import("./geocodelm.js?corrupt-cache")
    const bucket = await caches.open(api.cacheName)
    const url = new URL("files/suggest.bin", location.href).href
    await bucket.put(url, new Response(new Uint8Array([31, 139, 8, 0])))
    const hits = await api.suggest("San Fr")
    const after = api.getLoadedFiles().find(f => f.name === "suggest")
    return [hits[0]?.name, after?.source, after && after.bytes > 1000]
  })
  assert.deepEqual(corruptCacheRecovery, ["San Francisco", "network", true])

  // Change only one field in the real index, preserving the decoded length and valid gzip.
  for (const field of ["magic", "count"]) {
    const before = files.length
    const recovery = await page.evaluate(async field => {
      const api = await import("./geocodelm.js?corrupt-sug2-" + field)
      const bucket = await caches.open(api.cacheName)
      const url = new URL("files/suggest.bin", location.href).href
      const readIndex = async () => {
        const hit = await bucket.match(url)
        return new Response(hit.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
      }
      const raw = await readIndex()
      const header = new DataView(raw)
      const count = header.getUint32(4, true)
      if (field === "magic") header.setUint32(0, 0x42414421) // BAD!
      else header.setUint32(4, 0, true)
      await bucket.put(url, new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))))
      const hits = await api.suggest("San Fr")
      const after = api.getLoadedFiles().find(f => f.name === "suggest")
      const healed = await readIndex()
      const magic = String.fromCharCode(...new Uint8Array(healed, 0, 4))
      return [hits[0]?.name, after?.source, magic, count > 0 && new DataView(healed).getUint32(4, true) === count]
    }, field)
    assert.deepEqual(recovery, ["San Francisco", "network", "SUG2", true])
    assert.deepEqual(files.slice(before), ["suggest.bin"])
  }
  console.log("SUG2 magic and zero-record cache recovery PASS")

  await page.evaluate(async () => (await import("./geocodelm.js")).clearCache())
  let attempts = 0
  await page.route("**/files/suggest.bin", route => {
    attempts++
    if (attempts > 2) return route.continue()
    return route.fulfill({status:200,body:attempts === 1 ? Buffer.alloc(0) : Buffer.from([31,139,8])})
  })
  const recovery = await page.evaluate(async () => {
    const api = await import("./geocodelm.js?retry")
    const failed = await api.preload({suggest:true}).then(() => false, () => true)
    const cached = api.getLoadedFiles()
    const hits = await api.suggest("San Fr")
    return [failed,cached,hits[0]?.name]
  })
  assert.deepEqual(recovery,[true,[],"San Francisco"])
  assert.equal(attempts,3)

  await page.unroute("**/files/suggest.bin")
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "caches", {
      get() { throw new DOMException("CacheStorage disabled", "SecurityError") },
    })
  })
  await page.reload()
  await page.getByText("Asia/Tokyo").waitFor()
  assert.equal(await page.evaluate(async () => (await import("./geocodelm.js")).hasPersistentCache), false)
}

async function verifyHow(base, width, colorScheme, source) {
  const name = source ?? width + "-" + colorScheme
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 780 : 900 }, colorScheme })
  const how = new URL("how-it-works.html", base).href
  const errors = [], requests = []
  page.on("pageerror", e => errors.push(e.stack))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("requestfailed", r => errors.push(r.url() + " " + r.failure().errorText))
  page.on("response", r => { if (!r.ok()) errors.push(r.status() + " " + r.url()) })
  page.on("request", r => {
    requests.push(r.url())
    if (!r.url().startsWith(base.href)) errors.push("External request " + r.url())
  })
  const text = selector => page.locator(selector).innerText()
  async function layout() {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, name)
    assert(await page.locator("nav .brand").evaluate(node => node.clientHeight <= 32), name + " wrapped brand")
  }
  async function choose(id, label) {
    const button = page.locator("#" + id).getByRole("button", { name: label, exact: true })
    await button.click()
    assert.equal(await button.getAttribute("aria-pressed"), "true")
    await layout()
  }
  try {
    await page.goto(how)
    assert.deepEqual(errors, [])
    await layout()
    assert.equal(await page.locator("nav [aria-current=page]").innerText(), "How it works")
    assert.match(await text("#timezones"), /99\.98%.*237,941 GeoNames cities/s)
    assert.equal(await page.locator("#theme").getAttribute("aria-pressed"), String(colorScheme === "dark"))
    if (!source) await page.screenshot({path:join(out,name+"-how.png"),fullPage:true})
    await verifyMascot(page)
    assert.deepEqual(await page.locator(".packages b").allTextContents(), ["664 KB", "5.05 MB", "4.95 MB"])
    assert.match(await text("#size"), /10 Downing Street.*98 KB.*1\.17 GB.*320 MiB/s)
    for (const [query, place, zone] of [
      ["75008 (FR)", "Paris", "Europe/Paris"], ["Eiffel Tower", "Eiffel Tower", "Europe/Paris"],
      ["Audi 80331", "No place", "No time zone"], ["Springfield, MI", "Michigan", "America/Detroit"],
    ]) {
      await choose("trace", query)
      assert((await text("#place")).includes(place))
      assert((await text("#timezone")).includes(zone))
      if (query === "75008 (FR)") assert.match(await text(".path .skipped"), /Skipped/)
      if (query === "Audi 80331") assert.match(await text(".path .stop"), /0\.0001 < 0\.20/)
      else assert.match(await text("#match"), /matchCode.*exact/)
      for (const step of await page.locator(".path button").all()) {
        const previous = await text("#why")
        await step.click()
        assert.notEqual(await text("#why"), previous)
        await layout()
      }
    }
    for (const [query, id, label, highlight] of [
      ["Tokoy",31301,"Tokyo",null], ["munchen",20333,"München","München"],
      ["東京",31301,"東京","東京"], ["San Fr",26801,"San Francisco","San Fr"],
    ]) {
      await choose("prefix", query)
      assert((await text("#record")).includes("#" + id))
      assert.equal(await text("#preview"), label)
      assert.deepEqual(await page.locator("#preview mark").allTextContents(), highlight ? [highlight] : [])
      if (query === "Tokoy") assert.match(await text("#key"), /tokoy → tokyo/)
      assert.match(await text("#pivot"), /(35,153|38,529) left/)
      await page.locator("#comparison").press("End")
      assert.match(await text("#pivot"), query === "Tokoy" ? /No match/ : /found where the prefix starts/)
      await layout()
    }
    for (const [label, count, winner] of [
      ["City",1,"City"], ["District",2,"District"], ["Far side",3,"City"], ["Countryside",0,"Countryside"],
    ]) {
      await choose("borders", label)
      assert.equal(await page.locator("#crossings .hit").count(), count)
      assert.equal(await text("#scores .answer span"), winner)
      if (count === 3) assert.match(await text("#scores"), /\+1 −1 = 0/)
    }
    const cell = page.locator("#cell")
    await cell.scrollIntoViewIfNeeded()
    const box = await cell.boundingBox()
    await page.mouse.move(box.x + box.width * .56, box.y + box.height * .5)
    await page.mouse.down()
    assert.equal(await text("#scores .answer span"), "District")
    await page.mouse.move(box.x + box.width * .15, box.y + box.height * .15, {steps:8})
    await page.mouse.up()
    assert.equal(await text("#scores .answer span"), "Countryside")
    const before = await page.locator("#point").getAttribute("transform")
    await cell.press("ArrowRight")
    assert.notEqual(await page.locator("#point").getAttribute("transform"), before)
    for (const [label, tier, zone] of [
      ["Tokyo, JP",1,"Asia/Tokyo"], ["San Francisco, CA",2,"America/Los_Angeles"],
      ["El Paso, TX",3,"America/Denver"], ["Adak, AK (−176.6°)",3,"America/Adak"],
    ]) {
      await choose("zones", label)
      assert.equal(await text("#zone"), zone)
      assert.equal(await text("#tier"), "ANSWERED AT TIER " + tier)
      assert.equal(await page.locator(".tiers .unused").count(), 3-tier)
    }
    assert(requests.every(url => [how, new URL("pin.svg", base).href, new URL("mascot.svg", base).href].includes(url)), requests.join(", "))
    await page.emulateMedia({reducedMotion:"reduce"})
    await page.click("#theme")
    await page.reload()
    const next = colorScheme === "dark" ? "light" : "dark"
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), next)
    await page.click("#mascot")
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    assert.equal(await page.locator(".primary").getAttribute("href"), "index.html#try")
    assert.deepEqual(errors, [])
    console.log(name, "how-it-works PASS")
  } finally {
    await page.close()
  }
}
