// node apps/web/look.mjs datasets/page/shots
import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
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
  await verifyPreview()
  await verifyBuiltSite()
  for (const [width, height, colorScheme] of [[375,780,"light"],[1440,900,"light"],[720,900,"light"],[1440,900,"dark"]]) {
    await verify(origin, { viewport: { width, height }, colorScheme })
  }
} finally {
  await browser.close()
  server.close()
}

async function readiness(page) {
  const ready = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType("mark").map(m => [m.name, +m.startTime.toFixed(2)])))
  for (const key of ["search-ready", "suggest-ready"]) assert(ready[key] > 0 && ready[key] < 200, JSON.stringify(ready))
  return ready
}

async function settle(page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)))
}

async function mood(page, expected) {
  const button = page.locator(`#mascot[data-mood="${expected}"]`)
  await button.waitFor({timeout:3000})
  if (expected === "confused") assert.equal(await button.evaluate(node => getComputedStyle(node,"::after").content),'"?"')
  if (expected === "offline") assert(await button.evaluate(node => getComputedStyle(node,"::before").backgroundImage.includes("radial-gradient")))
  if (expected === "searching") assert(await button.locator("img").evaluate(node => node.getAnimations().some(a => a.effect.getTiming().duration < 1000)))
}

async function verifyMascot(page, name) {
  const button = page.locator("#mascot")
  await mood(page,"idle")
  const fox = button.locator("img")
  assert(await fox.isVisible())
  const box = await fox.boundingBox()
  assert(box && box.width >= 72 && box.height >= 72 && box.y > 0 && box.x >= 0 && box.x + box.width <= page.viewportSize().width)
  assert(await fox.evaluate(node => node.naturalWidth > 0 && node.naturalHeight > 0))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),0)
  if (name) {
    const bench = await page.locator(".bench").boundingBox()
    assert(bench.y + bench.height <= page.viewportSize().height, "Workbench below fold: " + JSON.stringify(bench))
    // Rasterize the actual hero at 4x without resizing it or reflowing the page.
    const session = await page.context().newCDPSession(page)
    const {data} = await session.send("Page.captureScreenshot", {clip:{...box,scale:4}})
    await session.detach()
    await writeFile(join(out,name+"-mascot.png"),Buffer.from(data,"base64"))
  }
  await button.click()
  await mood(page,"happy")
  const animations = await button.evaluate(node => node.getAnimations({subtree:true}).map(a => a.animationName))
  assert(animations.includes("hop") && animations.includes("ping"))
}

async function verifyPreview() {
  const page = await browser.newPage({ colorScheme: "light", viewport: { width: 375, height: 780 } })
  const errors = []
  page.on("pageerror", e => errors.push(e.stack))
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  try {
    await page.goto(new URL("./playground.html", import.meta.url).href)
    const hint = page.locator("#mapStatus")
    assert.equal(await hint.innerText(), "Static preview — run node apps/web/serve.ts (or serve datasets/page/site/) for live offline geocoding.")
    assert(await hint.isVisible())
    assert.equal(await page.locator("#card strong").textContent(), "Tokyo")
    assert.equal(await page.locator("#card .timezone").textContent(), "Asia/Tokyo")
    assert(await page.locator("#pin").isVisible())
    assert.equal(await page.locator(".matrix .provider").count(), 10)
    await page.screenshot({ path: join(out, "375-preview.png") })
    await verifyMascot(page)
    const mascot = page.locator("#mascot")
    await settle(page)
    await mascot.click()
    assert(await mascot.locator(".hop").evaluate(node => node.getAnimations().some(a => a.playState === "running")))
    await page.emulateMedia({reducedMotion:"reduce"})
    for (const key of ["Enter","Space"]) {
      await mood(page,"idle")
      await mascot.press(key)
      await mood(page,"happy")
      assert.equal(await mascot.evaluate(node => node.getAnimations({subtree:true}).length),0)
    }
    await page.evaluate(async () => {
      const icon = new Image()
      icon.src = document.querySelector('link[rel="icon"]').href
      await icon.decode()
    })
    await page.click("#theme")
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), "dark")
    for (const id of ["gps", "batch", "picker"]) {
      await page.click("#" + id + "Tab")
      assert(await page.locator("#" + id).isVisible())
      assert(await hint.isVisible())
    }
    await page.locator("#volumeTicks").getByRole("button", { name: "1M", exact: true }).click()
    assert.deepEqual(await page.locator("#costGoogle,#costMapbox,#costOpencage").allTextContents(),
      ["$3,550 / mo", "$4,500 / mo", "$500 / mo"])
    await page.locator("#volume").press("ArrowLeft")
    assert.equal(await page.locator("#volumeLabel").innerText(), "500k / mo")
    await page.getByRole("tab", { name: "@geocodelm/reverse" }).click()
    assert.match(await page.locator("#snippet").innerText(), /await reverseGeocode\(/)
    await page.getByRole("tab", { name: "Leaflet" }).click()
    assert.match(await page.locator("#snippet").innerText(), /from "leaflet"/)
    for (const id of ["copy", "copyJSON"]) {
      await page.click("#" + id)
      await page.locator("#" + id).filter({ hasText: "Copied" }).waitFor({ timeout: 2000 })
    }
    assert.deepEqual(errors, [])
    console.log("file:// static preview PASS")
  } finally {
    await page.close()
  }
}

async function verifyOverview(page, width) {
  const overview = page.locator("#overview")
  assert.equal(await overview.locator("button[aria-pressed=true]").innerText(), "Composite")
  const first = overview.locator("tbody tr").first()
  assert.match(await first.innerText(), /99\.29%\s+3\.23 ms/)
  for (const [name, score, lastTick, capillaryTime] of [
    ["Text", "99.04%", 256, "131.90 ms"],
    ["GPS", "99.55%", 8, "5.27 ms"],
    ["Composite", "99.29%", 128, "68.58 ms"],
  ]) {
    await overview.getByRole("button", { name, exact: true }).click()
    assert.equal(await first.locator("td").first().innerText(), score)
    const ticks = await overview.locator(".grid-x").allTextContents()
    assert.equal(Number(ticks.at(-1)), lastTick)
    assert.deepEqual(ticks.map(Number), ticks.map((_, i) => 2 ** (i + 1)))
    const markers = overview.locator(".plane .marker")
    assert.equal(await markers.count(), 4)
    assert.deepEqual(await overview.locator("tbody th").allTextContents(), ["geocodelm", "Capillary", "Tachyon", "Photon"])
    assert.equal(await markers.locator("b").innerText(), "geocodelm")
    const capillary = overview.locator("tbody tr").filter({ hasText: "Capillary" })
    assert.equal(await capillary.locator("td").last().innerText(), capillaryTime)
    const image = name === "Composite" ? "composite.svg" : "directions.svg"
    const svg = await readFile(new URL("../../evals/streets/" + image, import.meta.url), "utf8")
    const labels = await page.evaluate(source => {
      const chart = new DOMParser().parseFromString(source, "image/svg+xml")
      return [...chart.querySelectorAll("text")].map(label => label.textContent).join(" ")
    }, svg)
    for (const row of await overview.locator("tbody tr").all()) {
      const values = (await row.locator("th, td").allTextContents()).join(" ")
      assert.ok(labels.includes(values), image + " is missing " + values)
    }
    const positions = await markers.evaluateAll(points => points.map(point => point.getBoundingClientRect().x))
    const times = (await overview.locator("tbody td:last-child").allTextContents()).map(parseFloat)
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
    assert.equal(await page.locator(".status").innerText(), "Ready offline")
    assert.deepEqual(await page.locator("#proof strong").allTextContents(), ["0.008 ms", "99.7%", "$0"])
    assert.match(await page.locator("#example").innerText(), /geocode\("1-1 Chiyoda, Tokyo, Japan"\)/)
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
    await page.screenshot({ path: join(out, width + "-launch.png"), fullPage: true })
    await page.locator(".primary").click()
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
    for (const [label, pkg] of [["Forward","forward"],["Autocomplete","autocomplete"],["Postcodes","forward @geocodelm/data"],["Reverse","reverse"]]) {
      await page.getByRole("button", { name: label, exact: true }).click()
      assert.equal(await page.locator("#command").innerText(), "bun add @geocodelm/" + pkg)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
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
    assert.equal(await page.locator("#resources tbody tr").count(), 4)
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
  assert(existsSync(join(site, "playground.html")))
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
    await page.goto(origin + "/playground.html")
    await page.locator('#card[data-mode="forward"] .timezone').waitFor({ timeout: 10000 })
    assert.equal(await page.locator("#card .timezone").textContent(), "Asia/Tokyo")
    await page.locator(".map.live").waitFor({ timeout: 10000 })
    const ready = await readiness(page)
    await verifyMascot(page)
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
    console.log("datasets/page/site/ standalone",ready,"PASS")
  } finally {
    await page.close()
    host.close()
  }
}

function makeExifJpeg(lat, lng, le = true) {
  const tiffSize = 128
  const buf = Buffer.alloc(2 + 2 + 2 + 6 + tiffSize + 2)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  view.setUint16(0, 0xFFD8)
  view.setUint16(2, 0xFFE1)
  view.setUint16(4, 2 + 6 + tiffSize)
  buf.write("Exif\0\0", 6, "ascii")
  const tiff = 12
  view.setUint16(tiff, le ? 0x4949 : 0x4D4D)
  view.setUint16(tiff + 2, 42, le)
  view.setUint32(tiff + 4, 8, le)
  // IFD0: 1 entry pointing to GPS IFD at offset 26
  view.setUint16(tiff + 8, 1, le)
  view.setUint16(tiff + 10, 0x8825, le)
  view.setUint16(tiff + 12, 4, le)
  view.setUint32(tiff + 14, 1, le)
  view.setUint32(tiff + 18, 26, le)
  // GPS IFD at offset 26: 4 entries (LatRef, Lat, LngRef, Lng)
  const gps = tiff + 26
  view.setUint16(gps, 4, le)
  const writeEntry = (idx, tag, type, count, val, isAscii = false) => {
    const e = gps + 2 + idx * 12
    view.setUint16(e, tag, le)
    view.setUint16(e + 2, type, le)
    view.setUint32(e + 4, count, le)
    if (isAscii) view.setUint8(e + 8, val.charCodeAt(0))
    else view.setUint32(e + 8, val, le)
  }
  writeEntry(0, 1, 2, 2, lat < 0 ? "S" : "N", true)
  writeEntry(1, 2, 5, 3, 80)
  writeEntry(2, 3, 2, 2, lng < 0 ? "W" : "E", true)
  writeEntry(3, 4, 5, 3, 104)
  const writeDms = (pos, degVal) => {
    const abs = Math.abs(degVal), d = Math.floor(abs), m = Math.floor((abs - d) * 60), s = Math.round(((abs - d) * 60 - m) * 60 * 1000)
    view.setUint32(tiff + pos, d, le); view.setUint32(tiff + pos + 4, 1, le)
    view.setUint32(tiff + pos + 8, m, le); view.setUint32(tiff + pos + 12, 1, le)
    view.setUint32(tiff + pos + 16, s, le); view.setUint32(tiff + pos + 20, 1000, le)
  }
  writeDms(80, lat)
  writeDms(104, lng)
  view.setUint16(tiff + tiffSize, 0xFFD9)
  return buf
}

async function verify(origin, config) {
  const page = await browser.newPage(config)
  const name = config.viewport.width + "-" + config.colorScheme
  const errors = [], requests = [], bodies = []
  const shot = (suffix = "", fullPage = false) => page.screenshot({path:join(out,name+suffix+".png"),fullPage})
  const el = id => page.locator("#" + id)
  const text = id => el(id).innerText()
  const wait = (fn, arg) => page.waitForFunction(fn, arg, {timeout:10000})
  const metrics = () => page.evaluate(() => ({
    elapsed: document.querySelector("#elapsed").textContent,
    bytes: Number(document.querySelector("#bytes").textContent.replace(/[, B]/g, "")),
  }))
  const turn = () => el("card").getAttribute("data-turn")
  async function changed(before, mode) {
    await wait(([before,mode]) => {
      const {turn, mode:current} = document.querySelector("#card").dataset
      return turn && turn !== before && current === mode
    }, [before,mode])
  }
  async function submit(q, mode = "forward") {
    const before = await turn()
    await el("text").fill(q)
    await el("text").press("Enter")
    await changed(before, mode)
  }
  async function layout() {
    const report = await page.evaluate(() => ({
      overflow:document.documentElement.scrollWidth - document.documentElement.clientWidth,
      broken:[...document.images].filter(image => image.complete && !image.naturalWidth).map(image => image.src),
      status:performance.getEntriesByType("navigation")[0].responseStatus,
    }))
    if (report.overflow) console.error("Outside viewport", await page.evaluate(() =>
      [...document.querySelectorAll("body *")].filter(node => node.getBoundingClientRect().left + node.scrollWidth > document.documentElement.clientWidth)
        .map(node => [node.outerHTML.slice(0,65),node.scrollWidth,node.clientWidth,node.getBoundingClientRect().left]).slice(0,15)))
    assert.deepEqual(report, {overflow:0, broken:[], status:200}, name)
    assert.deepEqual(errors, [])
  }
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("pageerror", e => errors.push(e.stack))
  page.on("requestfailed", r => errors.push(r.url() + " " + r.failure().errorText))
  page.on("request", r => {
    requests.push(r.url())
    if (!r.url().startsWith(origin + "/")) errors.push("External request " + r.url())
  })
  page.on("response", response => {
    if (!response.ok()) errors.push(response.status() + " " + response.url())
    if (response.url().includes("/files/")) bodies.push({file:response.url().split("/").pop(), bytes:Number(response.headers()["content-length"])})
  })
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route("**/*", async route => {
    const url = route.request().url()
    if (!url.startsWith(origin + "/")) return route.abort()
    if (url.endsWith("/reverse-map.bin")) await gate
    await route.continue()
  })
  try {
    await page.goto(origin + "/playground.html", {waitUntil:"domcontentloaded"})
    await changed(null, "forward")
    assert.match(await text("card"), /Tokyo/)
    assert(requests.some(url => url.endsWith("/reverse-map.bin")))
    assert.equal(await page.locator(".map.live").count(), 0)
    const ready = await readiness(page)
    const packages = ["autocomplete","reverse","forward","data"].map(name => "@geocodelm/" + name)
    const installs = page.locator(".install")
    assert.deepEqual(await installs.allTextContents(),packages.map(pkg => "bun add " + pkg))
    assert.equal(await page.locator(".modes [role=tab]").count(),3)
    assert.equal(await el("scope").locator("option").count(),251)
    assert.match(await text("accuracy"), /99\.7%.*Time zone\s+99\.98%.*237,941 cities.*92\.4%.*96\.2%/is)
    assert.equal(await page.locator("#compare tbody tr").count(),5)
    const comparison = await text("compare")
    for (const word of [...packages,"Google Maps","Mapbox","Configure a fallback","Address Validation","delivery point"]) {
      assert(comparison.includes(word),word)
    }
    assert.doesNotMatch(await page.content(),/photon|geocodeStructured|(?:bun add |bunx |npm install |npx |from ["'])geocodelm/i)
    assert.match(await text("cacheState"),/Cache API/)
    assert.equal(await el("card").locator(".timezone").textContent(),"Asia/Tokyo")
    const startup = await metrics()
    assert(startup.bytes > 0)
    assert.equal(startup.bytes,bodies.filter(b => !["suggest.bin","map.wasm"].includes(b.file)).reduce((n,b) => n+b.bytes,0))
    const input = el("text")
    await input.evaluate(node => {
      node.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}))
      node.value = "San Fr"
      node.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true}))
    })
    await page.waitForTimeout(125)
    assert.equal(await el("list").isVisible(),false)
    await input.evaluate(node => node.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true})))
    await el("list").getByRole("option").first().waitFor({state:"visible",timeout:4000})
    assert.match(await text("list"), /San Francisco/)
    await input.press("Escape")
    assert.equal(await input.getAttribute("aria-expanded"), "false")
    release()
    await wait(() => document.querySelector("#world").dataset.view)
    await layout()
    await input.fill("Tokyo")
    await input.press("Escape")
    await input.blur()
    await shot()
    await verifyMascot(page,config.viewport.width === 1440 ? name : null)
    const wasDark = config.colorScheme === "dark"
    await el("theme").click()
    assert.equal(await el("theme").getAttribute("aria-pressed"),String(!wasDark))
    await el("theme").click()
    assert.equal(await el("theme").getAttribute("aria-pressed"),String(wasDark))
    await installs.first().click()
    await wait(() => document.querySelector(".install").textContent === "Copied")
    await page.evaluate(() => window.scrollTo(0,0))
    const openingPin = await el("pin").boundingBox()
    assert(openingPin.x > 0 && openingPin.x + openingPin.width < config.viewport.width)
    const index = bodies.length
    await input.fill("")
    await input.pressSequentially("San Fr",{delay:24})
    await mood(page,"searching")
    const options = page.getByRole("listbox").getByRole("option")
    await options.first().waitFor()
    assert((await options.count()) <= 6)
    assert.equal(await options.first().locator("b").textContent(),"San Francisco")
    assert.equal(await options.first().locator("mark").textContent(),"San Fr")
    await settle(page)
    await shot("-suggest")
    await input.press("ArrowUp")
    assert.equal(await input.getAttribute("aria-activedescendant"), "choice-" + ((await options.count())-1))
    await input.press("ArrowDown")
    assert.equal(await input.getAttribute("aria-activedescendant"),"choice-0")
    assert.equal(await text("pin"),"San Francisco")
    const initial = await turn()
    await input.press("Enter")
    await changed(initial,"forward")
    await mood(page,"happy")
    assert.match(await text("card"), /San Francisco/)
    assert.equal(await input.inputValue(),"San Francisco")
    assert.equal(await el("pin").isVisible(),true)
    assert.equal(await text("pin"),"San Francisco")
    assert.match(await text("card"),/confidence/i)
    assert.equal(JSON.parse(await text("json")).name,"San Francisco")
    const cold = await metrics()
    assert.match(cold.elapsed,/^Cold · .* ms$/)
    assert(cold.bytes > 0)
    assert.equal(cold.bytes,bodies.slice(index).reduce((n,b) => n+b.bytes,0))
    await wait(() => Number(document.querySelector("#world").dataset.view.split(",")[2]) > 10)
    await wait(() => document.querySelector("#world").dataset.view.startsWith("37.77,"))
    await shot("-near")
    await layout()
    const count = requests.length
    await submit("San Francisco")
    const warm = await metrics()
    assert.equal(warm.bytes,0)
    assert.match(warm.elapsed,/^Warm · .* ms$/)
    await el("offline").click()
    await mood(page,"offline")
    assert.match(await text("badge"),/Offline mode active/)
    await page.context().setOffline(true)
    await submit("San Francisco")
    assert.match(await text("card"),/San Francisco/)
    const offlineForward = await metrics()
    assert.equal(offlineForward.bytes,0)
    await mood(page,"happy")
    await mood(page,"offline")
    const concurrent = await page.evaluate(async () => {
      const api = await import("./geocodelm.js")
      const [batch, suggestion, tokyoA, tokyoB] = await Promise.allSettled([
        api.geocodeBatch(["San Francisco"]),
        api.suggest("Ber",{country:"DE"}),
        api.geocode("Tokyo"),
        api.geocode("Tokyo"),
      ])
      return [batch.value?.[0]?.name, suggestion.reason?.message, tokyoA.value?.name, tokyoB.value?.name]
    })
    assert.equal(concurrent[0],"San Francisco")
    assert.match(concurrent[1],/Offline.*DE/)
    assert.deepEqual(concurrent.slice(2),["Tokyo","Tokyo"])
    await input.fill("San Fr")
    await el("list").getByRole("option").first().waitFor()
    assert.match(await text("list"),/San Francisco/)
    await input.press("Escape")
    await el("scope").selectOption("DE")
    await submit("Berlin","error")
    assert.match(await text("card"),/Offline/)
    await el("scope").selectOption("")
    await submit("San Francisco")
    await el("world").scrollIntoViewIfNeeded()
    const box = await el("world").boundingBox()
    const x = box.x + box.width*.58, y = box.y + box.height*.32
    const before = await turn()
    await page.mouse.click(x,y)
    await changed(before,"reverse")
    const offlineReverse = await metrics()
    assert.equal(offlineReverse.bytes,0)
    assert.match(await text("card"),/Inside|Near|Region|At sea/i)
    assert.equal(requests.length,count,"Offline work attempted a request")
    await page.evaluate(() => window.scrollTo(0,0))
    await shot("-offline")
    await page.context().setOffline(false)
    await el("offline").click()
    await mood(page,"idle")
    assert.equal(await el("gpsTab").getAttribute("aria-selected"),"true")
    assert.equal(await page.locator(".privacy:visible").textContent(),"0 B sent")
    const pan = await turn(), old = await el("world").getAttribute("data-view")
    const drag = async (x,y,dx,dy) => {
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+dx,y+dy,{steps:6})
      await page.mouse.up()
    }
    await el("world").scrollIntoViewIfNeeded()
    const panBox = await el("world").boundingBox()
    await drag(panBox.x+panBox.width*.28,panBox.y + panBox.height*.26,54,22)
    await wait(view => document.querySelector("#world").dataset.view !== view,old)
    assert.equal(await turn(),pan,"Panning triggered a lookup")
    await el("pickerTab").click()
    await changed(pan,"forward")
    if (config.viewport.width === 1440 && config.colorScheme === "light") {
      for (let i = 0; i < 20; i++) await input.fill(i%2 ? "San Fr" : "Eiff")
      await el("list").getByRole("option").first().waitFor()
      assert.match(await text("list"),/^San Francisco/)
      await input.press("Escape")
    }
    if (config.viewport.width === 1440 && config.colorScheme === "light") {
      const zooms = []
      for (const [query,kind] of [["France","country"],["California","area"],["Tokyo","town"],["75008","postcode"]]) {
        if (kind === "postcode") {
          await el("scope").selectOption("FR")
          await el("kind").selectOption("postcode")
        }
        await submit(query)
        const place = JSON.parse(await text("json"))
        assert.equal(place.kind,kind)
        assert((await text("snippet")).includes(query))
        await wait(p => document.querySelector("#world").dataset.view.startsWith(p.lat + "," + p.lng + ","),place)
        zooms.push(Number((await el("world").getAttribute("data-view")).split(",")[2]))
      }
      assert(zooms.every((z,i) => !i || z > zooms[i-1]), JSON.stringify(zooms))
      assert.match(await text("snippet"),/FR/)
      await el("kind").selectOption("")
      await el("scope").selectOption("")
      await el("all").click()
      await wait(() => document.querySelector("#world").dataset.view.endsWith(",1"))
      await el("closer").click()
      await wait(() => document.querySelector("#world").dataset.view.endsWith(",2"))
      assert.match(await text("scale"), /^\d+(?:\.\d+)? (?:km|m)$/, "Expected finite scale bar on normal zoom")
      await el("wider").click()
      await wait(() => document.querySelector("#world").dataset.view.endsWith(",1"))
      await page.locator("summary").click()
      assert.match(await text("ledger"),/suggest +[\d,]+ B/)
      await page.locator("summary").click()
    }
    // Bolded prefix highlights for "San Fran" + typo-tolerant typeahead ("San Frans" -> "San Francisco")
    await input.fill("")
    await input.pressSequentially("San Fran", { delay: 14 })
    const hlOptions = page.getByRole("listbox").getByRole("option")
    await hlOptions.first().waitFor({ state: "visible", timeout: 4000 })
    assert.equal(await hlOptions.first().locator("b").textContent(), "San Francisco")
    assert.equal(await hlOptions.first().locator("b mark").textContent(), "San Fran")
    const markWeight = await hlOptions.first().locator("b mark").evaluate(n => Number(getComputedStyle(n).fontWeight))
    assert(markWeight >= 600, "Expected bold <mark> highlight, got font-weight " + markWeight)
    await input.press("Escape")

    await page.getByRole("button", { name: "San Frans", exact: true }).click()
    const typoOptions = page.getByRole("listbox").getByRole("option")
    await typoOptions.first().waitFor({ state: "visible", timeout: 4000 })
    assert.equal(await typoOptions.first().locator("b").textContent(), "San Francisco")
    assert.equal(await typoOptions.first().locator("b mark").textContent(), "San Fran")
    await input.press("Escape")

    // Structured autocomplete ("Springfield, IL" -> Springfield, Illinois at #1)
    await input.fill("")
    await input.pressSequentially("Springfield, IL", { delay: 12 })
    const structOptions = page.getByRole("listbox").getByRole("option")
    await structOptions.first().waitFor({ state: "visible", timeout: 4000 })
    assert.equal(await structOptions.first().locator("b").textContent(), "Springfield")
    assert.match(await structOptions.first().locator("small").textContent(), /Illinois/)
    await input.press("Escape")

    // Honest junk rejection ("Audi 80331" -> clean No place found, not a hallucinated town)
    const beforeJunk = await turn()
    await page.getByRole("button", { name: "Audi 80331", exact: true }).click()
    await changed(beforeJunk, "forward")
    await mood(page,"confused")
    assert.match(await text("card"), /No place found/)
    assert.match(await text("card"), /Abstained cleanly/)
    assert.equal(JSON.parse(await text("json")), null)

    // Interactive monthly cost & savings calculator
    assert.equal(await text("volumeLabel"), "100k / mo")
    await el("volumeTicks").getByRole("button", { name: "10k", exact: true }).click()
    assert.equal(await text("costGoogle"), "$0 / mo (free tier)")
    assert.equal(await text("costMapbox"), "$50 / mo")
    assert.equal(await text("costOpencage"), "$50 / mo")
    await layout()
    await el("volumeTicks").getByRole("button", { name: "100k", exact: true }).click()
    assert.equal(await text("costGoogle"), "$450 / mo")
    assert.equal(await text("costMapbox"), "$500 / mo")
    assert.equal(await text("costOpencage"), "$50 / mo")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
    await el("volumeTicks").getByRole("button", { name: "500k", exact: true }).click()
    assert.equal(await text("volumeLabel"), "500k / mo")
    assert.equal(await text("costGoogle"), "$2,050 / mo")
    assert.equal(await text("costMapbox"), "$2,500 / mo")
    assert.equal(await text("costOpencage"), "$125 / mo")
    await el("volume").fill("3")
    await el("volume").dispatchEvent("input")
    assert.equal(await text("volumeLabel"), "1M / mo")
    assert.equal(await text("costGoogle"), "$3,550 / mo")
    assert.equal(await text("costMapbox"), "$4,500 / mo")
    assert.equal(await text("costOpencage"), "$500 / mo")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
    await el("volumeTicks").getByRole("button", { name: "5M", exact: true }).click()
    assert.equal(await text("volumeLabel"), "5M / mo")
    assert.equal(await text("costGoogle"), "$9,550 / mo")
    assert.equal(await text("costMapbox"), "Custom quote")
    assert.equal(await text("costOpencage"), "Custom")
    await el("volumeTicks").getByRole("button", { name: "10M", exact: true }).click()
    assert.equal(await text("volumeLabel"), "10M / mo")
    assert.equal(await text("costGoogle"), "$11,450 / mo")
    assert.equal(await text("costMapbox"), "Custom quote")
    assert.equal(await text("costOpencage"), "Custom")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
    await layout()
    assert.match(await text("costSavings"), /Save \$137,400 \/ yr vs Google/)
    await el("volumeTicks").getByRole("button", { name: "100k", exact: true }).click()
    assert.equal(await text("volumeLabel"), "100k / mo")

    await page.getByRole("button",{name:"Eiffel Tower"}).click()
    await wait(() => document.querySelector("#world").dataset.view.startsWith("48.858,"))
    await el("world").scrollIntoViewIfNeeded()
    const pin = await el("pin").boundingBox()
    const drop = await turn()
    await drag(pin.x+pin.width/2,pin.y+15,5,6)
    await changed(drop,"reverse")
    assert.match(await text("card"),/Nearby sights/)
    assert(JSON.parse(await text("json")).landmarks.length > 0)
    await shot("-sights")
    await el("batchTab").click()
    // Default messy CRM rows showcase exact, fuzzy, unmatched status pills + IANA timezone pills
    await el("run").click()
    await wait(() => !document.querySelector("#download").disabled)
    await mood(page,"happy")
    assert.match(await text("report"), /7 rows · 5 matched · 2 unmatched/)
    const defaultStatuses = await page.locator("#preview tbody .status-pill").allTextContents()
    assert(defaultStatuses.includes("exact"), JSON.stringify(defaultStatuses))
    assert(defaultStatuses.includes("fuzzy"), JSON.stringify(defaultStatuses))
    assert(defaultStatuses.includes("unmatched"), JSON.stringify(defaultStatuses))
    const defaultZones = await page.locator("#preview tbody .timezone").allTextContents()
    assert(defaultZones.includes("America/Los_Angeles"), JSON.stringify(defaultZones))
    assert(defaultZones.includes("Asia/Tokyo"), JSON.stringify(defaultZones))
    assert(defaultZones.includes("Europe/London"), JSON.stringify(defaultZones))
    await layout()
    await el("paste").fill("Lyon, France\nTokyo\nAudi 80331")
    await el("run").click()
    await wait(() => !document.querySelector("#download").disabled)
    assert.match(await text("report"),/3 rows · 2 matched · 1 unmatched/)
    await el("format").selectOption("fields")
    await el("paste").fill("San Francisco, CA, 94105, US\nSan Francisco, NY, 94105, US")
    await el("run").click()
    await wait(() => !document.querySelector("#download").disabled)
    assert.match(await text("report"),/2 rows · 1 matched · 1 unmatched/)
    await el("sample").click()
    await el("run").click()
    await el("cancel").click()
    await wait(() => document.querySelector("#report").textContent.includes("Cancelled"))
    await el("run").click()
    await wait(() => !document.querySelector("#download").disabled)
    const summary = await text("report")
    assert.match(summary,/250 rows · \d+ matched · \d+ unmatched · [\d.]+ ms · 0 rows sent to any server/)
    assert(Number(summary.match(/(\d+) matched/)[1]) > 225, summary)
    assert(await page.locator("#preview tbody tr").count() > 0)
    await el("minimum").fill("0.90")
    assert.notEqual((await text("report")).split(" · ")[1],summary.split(" · ")[1])
    await el("filter").selectOption("Unmatched")
    assert(await page.locator("#preview tbody tr").count() > 0)
    await el("minimum").fill("0.20")
    await el("filter").selectOption("Matched")
    assert(!/Unmatched/.test(await text("preview")))
    const [download] = await Promise.all([page.waitForEvent("download"),el("download").click()])
    const csv = await readFile(await download.path(),"utf8")
    assert.equal(csv.split("\r\n").length,251)
    for (const header of ["geo_confidence","geo_timezone","geo_matchCode"]) assert(csv.includes(JSON.stringify(header)))
    assert.match(csv,/America\//)
    assert.match(await text("speed"),/rows\/sec/i)
    await layout()
    await el("batch").evaluate(section => section.scrollIntoView())
    await shot("-batch")
    const tabs = await el("playground").getByRole("tab").all()
    assert.equal(tabs.length, 8)
    const tabNames = []
    for (const tab of tabs) {
      tabNames.push(await tab.textContent())
      await tab.click()
      assert.equal(await tab.getAttribute("aria-selected"),"true")
      const code = await text("snippet")
      assert(code.length > 60)
      assert.match(code, /from "@geocodelm\/(autocomplete|forward|reverse)/)
      assert.doesNotMatch(code,/photon|geocodeStructured|from "geocodelm/i)
      if (tabNames.at(-1) === "Cloudflare Worker (R2)") assert.match(code,/env\.GEOCODELM_R2.*transport: "http"/)
      if (tabNames.at(-1) === "Batch CSV") assert.match(code,/@geocodelm\/data/)
      await layout()
    }
    assert.deepEqual(tabNames,[...packages.slice(0,3),"Google / Mapbox Hybrid","Cloudflare Worker (R2)","Batch CSV","MapLibre","Leaflet"])
    assert(!tabNames.some(label => /photon/i.test(label)), JSON.stringify(tabNames))
    const pageBody = await page.locator("body").innerText()
    assert(!/photon/i.test(pageBody), "Unexpected Photon mention in showcase")
    assert(!/geocodeStructured/.test(pageBody), "Unexpected geocodeStructured API name")
    await page.getByRole("tab", { name: "Google / Mapbox" }).click()
    const compatSnippet = await text("snippet")
    assert.match(compatSnippet, /createGoogleCompat/)
    assert.match(compatSnippet, /createMapboxCompat/)
    assert.match(compatSnippet, /hybrid:\s*\{\s*mode:\s*"auto"/)
    await page.getByRole("tab", { name: "@geocodelm/forward" }).click()
    assert.match(await text("snippet"), /geocode\(\{\s*city:.*\s+region:.*\s+postcode:.*\s+country:/)
    await el("copy").click()
    await wait(() => document.querySelector("#copy").textContent === "Copied")
    await el("copyJSON").click()
    await wait(() => document.querySelector("#copyJSON").textContent === "Copied")
    await page.getByRole("tab",{name:"@geocodelm/forward"}).click()
    await el("playground").screenshot({path:join(out,name+"-code.png")})
    await layout()
    await el("compare").screenshot({path:join(out,name+"-compare.png")})
    await el("packages").screenshot({path:join(out,name+"-packages.png")})
    await el("pricing").screenshot({path:join(out,name+"-pricing.png")})
    await shot("-full",true)
    for (const [filename,content] of [
      ["test.csv",'id,where,iso\r\n1,"Lyon, France",FR\r\n2,"Paris\nFrance",FR'],
      ["test.jsonl",'{"where":"Tokyo","iso":"JP"}\n{"where":"Berlin","iso":"DE"}'],
    ]) {
      await el("file").setInputFiles({name:filename,mimeType:"text/plain",buffer:Buffer.from(content)})
      await wait(file => document.querySelector("#fileName").textContent === file,filename)
      await el("location").selectOption("where")
      await el("country").selectOption("iso")
      await el("run").click()
      await wait(() => !document.querySelector("#download").disabled)
      assert.match(await text("report"),/2 rows · 2 matched/)
    }
    await el("file").setInputFiles({name:"empty.csv",mimeType:"text/csv",buffer:Buffer.from('location\n""\nParis\n""')})
    await wait(() => document.querySelector("#fileName").textContent === "empty.csv")
    await el("run").click()
    await wait(() => !document.querySelector("#download").disabled)
    assert.match(await text("report"),/3 rows · 1 matched · 2 unmatched/)
    assert.deepEqual(await page.locator("#preview tbody td:nth-child(2)").allTextContents(),
      ["Unmatched","Paris, Île-de-France, France","Unmatched"])
    await el("pickerTab").click()
    await el("gpsTab").click()
    for (const [i,zone] of ["Asia/Tokyo","Europe/London","Atlantic/Canary","America/Phoenix"].entries()) {
      const before = await turn()
      await page.locator("#presets button").nth(i).click()
      await changed(before,"reverse")
      assert.equal(await el("card").locator(".timezone").textContent(),zone)
      await layout()
    }
    // Sample GPX route button plots London -> Paris -> Geneva with 0 B uploaded
    const gpxReqs = requests.length
    const beforeGpx = await turn()
    await el("sampleGpx").click()
    await changed(beforeGpx, "reverse")
    await mood(page,"happy")
    const gpxCard = await text("card")
    assert.match(gpxCard, /London → Paris → Geneva/)
    assert.match(gpxCard, /0 B uploaded/i)
    assert.match(gpxCard, /3 countries \(GB, FR, CH\)/)
    const gpxZones = await el("card").locator(".timezone").allTextContents()
    assert.deepEqual(gpxZones, ["Europe/London", "Europe/Paris", "Europe/Zurich"])
    assert.equal(requests.length, gpxReqs, "Sample GPX route attempted a network request")
    await wait(() => document.querySelector("#world").dataset.route === "9")
    const gpxScale = await text("scale")
    assert.match(gpxScale, /^\d+(?:\.\d+)? (?:km|m)$/, "Expected finite scale bar on GPX route, got " + gpxScale)
    assert(!/Infinity|NaN/i.test(gpxScale), "Invalid scale bar: " + gpxScale)
    if (name === "1440-light" || name === "375-light") {
      await shot("-gpx")
    }
    await layout()

    // Dropping a real binary JPEG with EXIF GPS resolves Tokyo (Asia/Tokyo) locally with 0 B uploaded
    const exifReqs = requests.length
    const beforeExif = await turn()
    await el("geoFile").setInputFiles({
      name: "tokyo-photo.jpg",
      mimeType: "image/jpeg",
      buffer: makeExifJpeg(35.6586, 139.7454, config.colorScheme !== "dark"),
    })
    await changed(beforeExif, "reverse")
    assert.match(await text("card"), /Tokyo/)
    assert.match(await text("card"), /EXIF · 0 B uploaded/i)
    assert.equal(await el("card").locator(".timezone").textContent(), "Asia/Tokyo")
    assert.equal(requests.length, exifReqs, "EXIF JPEG lookup attempted a network request")
    await layout()

    // Cold unvisited-country EXIF photo (Sydney, AU) must resolve locally with 0 B and never fetch AU.bin or AU-sights.bin
    const coldExifReqs = requests.length
    const beforeColdExif = await turn()
    await el("geoFile").setInputFiles({
      name: "sydney-photo.jpg",
      mimeType: "image/jpeg",
      buffer: makeExifJpeg(-33.8688, 151.2093, config.colorScheme === "dark"),
    })
    await changed(beforeColdExif, "reverse")
    assert.match(await text("card"), /Sydney/)
    assert.match(await text("card"), /EXIF · 0 B uploaded/i)
    assert.equal(await el("card").locator(".timezone").textContent(), "Australia/Sydney")
    assert.equal(requests.length, coldExifReqs, "Cold AU EXIF photo leaked a network request: " + requests.slice(coldExifReqs).join(", "))
    assert(!requests.some(u => /\/AU(?:-sights)?\.bin$/.test(u)), "Cold EXIF photo downloaded AU country/sights pack")
    await layout()

    if (name === "1440-light") {
      // Strict EXIF ref check: missing/invalid GPSLatitudeRef must be rejected instead of defaulting to N/E
      const badExif = makeExifJpeg(35.6586, 139.7454, true)
      badExif[12 + 26 + 2 + 8] = 0 // corrupt GPSLatitudeRef ('N' -> '\0')
      const beforeBadExif = await turn()
      await el("geoFile").setInputFiles({ name: "bad-ref.jpg", mimeType: "image/jpeg", buffer: badExif })
      await changed(beforeBadExif, "reverse")
      assert.match(await text("card"), /No GPS EXIF found/)

      // Strict GPX attribute check: missing lat/lon must not coerce to 0°
      const beforeBadGpx = await turn()
      await el("geoFile").setInputFiles({
        name: "missing-attrs.gpx",
        mimeType: "application/gpx+xml",
        buffer: Buffer.from('<gpx><trk><trkseg><trkpt lat="" lon="10"/><trkpt lon="20"/></trkseg></trk></gpx>'),
      })
      await changed(beforeBadGpx, "error")
      assert.match(await text("card"), /No <trkpt>/)

      // Dateline-crossing GPX route must fit the shorter Pacific arc near ±180° instead of spanning the whole world
      const beforeDateline = await turn()
      await el("geoFile").setInputFiles({
        name: "pacific.gpx",
        mimeType: "application/gpx+xml",
        buffer: Buffer.from('<gpx><trk><trkseg><trkpt lat="-18.1416" lon="178.4419"/><trkpt lat="-13.8333" lon="-171.7514"/></trkseg></trk></gpx>'),
      })
      await changed(beforeDateline, "reverse")
      await wait(() => document.querySelector("#world").dataset.route === "2")
      const [, datelineLng, datelineZoom] = (await el("world").getAttribute("data-view")).split(",").map(Number)
      assert(Math.abs(datelineLng) > 160 && datelineZoom > 5, "Expected Pacific dateline framing, got lng=" + datelineLng + " zoom=" + datelineZoom)
    }

    const beforePick = await turn()
    await el("pickerTab").click()
    await changed(beforePick, "forward")
    await el("near").click()
    assert.equal(await el("near").getAttribute("aria-pressed"),"true")
    await el("list").getByRole("option").first().waitFor({ state: "visible", timeout: 4000 })
    assert(await el("list").locator(".dist").count() > 0, "Expected distanceKm pill when Near pin is active")
    assert.match(await text("snippet"),/"near"/)
    await input.press("Escape")
    await el("near").click()
    await input.press("Escape")
    await input.fill("")
    await el("scope").selectOption("NZ")
    await input.press("Escape")
    assert.equal(await text("warmCountry"),"Warm NZ pack")
    await el("warmCountry").click()
    await wait(() => document.querySelector("#warmCountry").textContent === "NZ pack ready")
    await el("scope").selectOption("")
    await submit("z".repeat(1600))
    assert.match(await text("card"),/No place found/)
    await submit(" ")
    await layout()
    const proof = await page.evaluate(async () => {
      const api = await import("./geocodelm.js")
      const places = await api.candidates("Paris",{country:"FR"})
      const nearby = await api.reverseGeocodeBatch([{lat:48.858,lng:2.294}])
      const stats = api.getNetworkStats()
      return [places[0]?.country, nearby[0]?.country, stats.bytes, api.getLoadedFiles().reduce((sum,f) => sum+f.bytes,0)]
    })
    assert.deepEqual(proof.slice(0,2), ["FR","FR"])
    assert.equal(proof[2],proof[3])
    assert.equal(proof[2],bodies.reduce((n,b) => n+b.bytes,0))
    await layout()

    // Browser Cache API persistence across a real page.reload() + offline verification (0 B transferred)
    const filesBeforeReload = bodies.length
    await page.reload({ waitUntil: "domcontentloaded" })
    await changed(null, "forward")
    await wait(() => document.querySelector("#world").dataset.view)
    await wait(() => performance.getEntriesByType("mark").some(m => m.name === "suggest-ready"))
    assert.match(await text("card"), /Tokyo/)
    const reloadStartup = await metrics()
    assert.equal(reloadStartup.bytes, 0, "Expected 0 bytes on cached reload")
    assert.match(reloadStartup.elapsed, /^Warm · .* ms$/)
    assert.equal(bodies.length, filesBeforeReload, "Reload fetched /files/* instead of hitting Cache API")

    await el("offline").click()
    assert.match(await text("badge"), /Offline mode active/)
    await page.context().setOffline(true)
    const offlineReloadReqs = requests.length
    await submit("San Francisco")
    assert.match(await text("card"), /San Francisco/)
    const reloadOfflineForward = await metrics()
    assert.equal(reloadOfflineForward.bytes, 0)
    assert.match(reloadOfflineForward.elapsed, /^Warm · .* ms$/)
    await el("text").fill("San Frans")
    await el("list").getByRole("option").first().waitFor({ state: "visible", timeout: 4000 })
    assert.equal(await el("list").getByRole("option").first().locator("b").textContent(), "San Francisco")
    await el("text").press("Escape")
    await el("world").scrollIntoViewIfNeeded()
    const reloadBox = await el("world").boundingBox()
    const beforeReloadRev = await turn()
    await page.mouse.click(reloadBox.x + reloadBox.width * .55, reloadBox.y + reloadBox.height * .35)
    await changed(beforeReloadRev, "reverse")
    const reloadOfflineReverse = await metrics()
    assert.equal(reloadOfflineReverse.bytes, 0)
    assert.equal(requests.length, offlineReloadReqs, "Offline reload search attempted a network request")
    await page.context().setOffline(false)
    await el("offline").click()

    if (name === "1440-light") {
      await el("pickerTab").click()
      await changed(beforeReloadRev,"forward")
      // Cold concurrent offline lookups (empty in-memory map, racing on Cache API pending promise)
      // must each receive an independent ArrayBuffer and never throw detached-ArrayBuffer errors.
      const concurrentOfflineCold = await page.evaluate(async () => {
        const api = await import("./geocodelm.js?concurrent-offline")
        api.setOffline(true)
        const [a, b] = await Promise.all([
          api.geocode("Tokyo"),
          api.geocode("Tokyo"),
        ])
        return [a?.name, b?.name, a?.country, b?.country]
      })
      assert.deepEqual(concurrentOfflineCold, ["Tokyo", "Tokyo", "JP", "JP"])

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
        const before = bodies.length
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
        assert.deepEqual(bodies.slice(before).map(b => b.file), ["suggest.bin"])
      }
      console.log("SUG2 magic and zero-record cache recovery PASS")

      // Clear cache button evicts memory + Cache API so the next lookup is a genuine Cold download
      await el("clearCache").click()
      await wait(() => document.querySelector("#mapStatus").textContent.includes("Cache cleared"))
      const clearedState = await page.evaluate(async () => {
        const api = await import("./geocodelm.js")
        return [api.getLoadedFiles().length, await caches.has(api.cacheName)]
      })
      assert.deepEqual(clearedState, [0, false])
      await submit("Tokyo")
      const coldAfterClear = await metrics()
      assert.match(coldAfterClear.elapsed, /^Cold · .* ms$/)
      assert(coldAfterClear.bytes > 0)

      // Network retry recovery on corrupt download (cache cleared first so suggest.bin hits network)
      await el("clearCache").click()
      await wait(() => document.querySelector("#mapStatus").textContent.includes("Cache cleared"))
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

      // Restricted environments where accessing globalThis.caches throws SecurityError
      // must fall back cleanly to memory without throwing during module initialization.
      const restricted = await browser.newPage(config)
      const restrictedErrors = []
      restricted.on("pageerror", e => restrictedErrors.push(e.stack))
      restricted.on("console", m => { if (m.type() === "error") restrictedErrors.push(m.text()) })
      await restricted.addInitScript(() => {
        Object.defineProperty(globalThis, "caches", {
          configurable: true,
          get() { throw new DOMException("CacheStorage disabled", "SecurityError") },
        })
      })
      try {
        await restricted.goto(origin + "/playground.html", { waitUntil: "domcontentloaded" })
        await restricted.waitForFunction(() => document.querySelector("#card")?.dataset?.mode === "forward", null, { timeout: 10000 })
        const restrictedState = await restricted.evaluate(async () => {
          const api = await import("./geocodelm.js")
          const hit = await api.geocode("Tokyo")
          return [api.hasPersistentCache, hit?.name]
        })
        assert.deepEqual(restrictedState, [false, "Tokyo"])
        assert.equal(await restricted.locator("#cacheState").textContent(),"Memory only")
        assert.deepEqual(restrictedErrors, [])
      } finally {
        await restricted.close()
      }
    }
    await layout()
    await rm(join(out,name+"-failure.png"), {force:true})
    console.log(name,{ready,startup,cold,warm,offlineForward,offlineReverse,reloadStartup,reloadOfflineForward,reloadOfflineReverse,summary},"PASS")
  } catch (error) {
    console.error(name,errors,await text("card"),await text("report"))
    await shot("-failure")
    throw error
  } finally {
    release()
    await page.close()
  }
}

async function verifyHow(base, width, colorScheme, source) {
  const name = source ?? width + "-" + colorScheme
  const page = await browser.newPage({ viewport: { width, height: width === 375 ? 780 : 900 }, colorScheme })
  const how = new URL("how-it-works.html", base).href
  const workbench = new URL("playground.html", base).href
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
    await page.click("#zoom")
    assert.match(await text("#scale-label"), /less than one pixel/)
    await page.click("#zoom")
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
    for (const selector of ["nav .links a[href='playground.html']", ".primary"]) {
      await page.click(selector)
      await page.waitForURL(workbench)
      if (base.protocol === "file:") await page.locator("#card .timezone").waitFor()
      else {
        await page.locator('#card[data-mode="forward"] .timezone').waitFor()
        await page.locator(".map.live").waitFor()
      }
      await layout()
      await page.getByRole("link", {name:"How it works"}).click()
      await page.waitForURL(how)
    }
    assert.deepEqual(errors, [])
    console.log(name, "how-it-works PASS")
  } finally {
    await page.close()
  }
}
