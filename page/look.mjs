// node page/look.mjs data/page/shots
import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync, globSync } from "node:fs"
import { mkdir, readFile, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { join } from "node:path"
import { serve } from "./serve.ts"

const out = process.argv[2] ?? "data/page/shots"
await mkdir(out, { recursive: true })
const require = createRequire(import.meta.url)
const latest = pattern => globSync(join(homedir(), pattern)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
async function launch() {
  const failures = []
  for (const path of ["playwright", "playwright-core", ...latest(".bun/install/cache/playwright-core@*")]) {
    let chromium
    try { chromium = require(path).chromium } catch { continue }
    const executablePath = [chromium.executablePath(),
      ...latest("Library/Caches/ms-playwright/chromium-*/chrome-*/Chromium.app/Contents/MacOS/Chromium"),
      ...latest("Library/Caches/ms-playwright/chromium-*/chrome-*/*.app/Contents/MacOS/Google Chrome for Testing"),
      ...latest("Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell"),
    ].find(p => existsSync(p))
    try {
      const browser = await chromium.launch({ executablePath, headless: true })
      console.log("Chromium", browser.version(), "via", require.resolve(path))
      return browser
    } catch (error) { failures.push(error) }
  }
  throw new AggregateError(failures, "No runnable local Playwright/Chromium pair")
}

const browser = await launch()
const server = serve(0)
try {
  await once(server, "listening")
  const origin = "http://127.0.0.1:" + server.address().port
  for (const [width, height, colorScheme] of [[1440,900,"light"],[720,900,"light"],[375,780,"light"],[1440,900,"dark"]]) {
    await verify(origin, { viewport: { width, height }, colorScheme })
  }
} finally {
  await browser.close()
  server.close()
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
    await page.goto(origin, {waitUntil:"domcontentloaded"})
    await changed(null, "forward")
    assert.match(await text("card"), /Tokyo/)
    assert(requests.some(url => url.endsWith("/reverse-map.bin")))
    assert.equal(await page.locator(".map.live").count(), 0)
    const ready = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType("mark").map(m => [m.name, +m.startTime.toFixed(2)])))
    assert(ready["search-ready"] < 200, JSON.stringify(ready))
    assert(ready["suggest-ready"] > 0 && ready["suggest-ready"] < 200, JSON.stringify(ready))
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
    const openingPin = await el("pin").boundingBox()
    assert(openingPin.x > 0 && openingPin.x + openingPin.width < config.viewport.width)
    const index = bodies.length
    await input.fill("")
    await input.pressSequentially("San Fr",{delay:24})
    const options = page.getByRole("listbox").getByRole("option")
    await options.first().waitFor()
    assert((await options.count()) <= 6)
    assert.equal(await options.first().locator("b").textContent(),"San Francisco")
    assert.equal(await options.first().locator("mark").textContent(),"San Fr")
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)))
    await shot("-suggest")
    await input.press("ArrowUp")
    assert.equal(await input.getAttribute("aria-activedescendant"), "choice-" + ((await options.count())-1))
    await input.press("ArrowDown")
    assert.equal(await input.getAttribute("aria-activedescendant"),"choice-0")
    assert.equal(await text("pin"),"San Francisco")
    const initial = await turn()
    await input.press("Enter")
    await changed(initial,"forward")
    assert.match(await text("card"), /San Francisco/)
    assert.equal(await input.inputValue(),"San Francisco")
    assert.equal(await el("pin").isVisible(),true)
    assert.equal(await text("pin"),"San Francisco")
    assert.match(await text("card"),/confidence/)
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
    assert.match(await text("badge"),/Offline mode active/)
    await page.context().setOffline(true)
    await submit("San Francisco")
    assert.match(await text("card"),/San Francisco/)
    const offlineForward = await metrics()
    assert.equal(offlineForward.bytes,0)
    const concurrent = await page.evaluate(async () => {
      const api = await import("./geocodelm.js")
      const [batch, suggestion] = await Promise.allSettled([
        api.geocodeBatch(["San Francisco"]),
        api.suggest("Ber",{country:"DE"}),
      ])
      return [batch.value?.[0]?.name, suggestion.reason?.message]
    })
    assert.equal(concurrent[0],"San Francisco")
    assert.match(concurrent[1],/Offline.*DE/)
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
    assert.match(await text("card"),/Inside|Near|Region|At sea/)
    assert.equal(requests.length,count,"Offline work attempted a request")
    await page.evaluate(() => window.scrollTo(0,0))
    await shot("-offline")
    await page.context().setOffline(false)
    await el("offline").click()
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
      await el("wider").click()
      await wait(() => document.querySelector("#world").dataset.view.endsWith(",1"))
      await page.locator("summary").click()
      assert.match(await text("ledger"),/suggest +[\d,]+ B/)
      await page.locator("summary").click()
    }
    // Typo-tolerant typeahead ("San Frans" -> "San Francisco")
    await page.getByRole("button", { name: "San Frans", exact: true }).click()
    const typoOptions = page.getByRole("listbox").getByRole("option")
    await typoOptions.first().waitFor({ state: "visible", timeout: 4000 })
    assert.equal(await typoOptions.first().locator("b").textContent(), "San Francisco")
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
    assert.match(await text("card"), /No place found/)
    assert.match(await text("card"), /Abstained cleanly/)
    assert.equal(JSON.parse(await text("json")), null)

    // Interactive monthly cost & savings calculator
    assert.equal(await text("volumeLabel"), "100k / mo")
    assert.equal(await text("costGoogle"), "$450 / mo")
    assert.equal(await text("costMapbox"), "$500 / mo")
    assert.equal(await text("costOpencage"), "$50 / mo")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
    await el("volume").fill("3")
    await el("volume").dispatchEvent("input")
    assert.equal(await text("volumeLabel"), "1M / mo")
    assert.equal(await text("costGoogle"), "$3,550 / mo")
    assert.equal(await text("costMapbox"), "$5,000 / mo")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
    await el("volumeTicks").getByRole("button", { name: "10M", exact: true }).click()
    assert.equal(await text("volumeLabel"), "10M / mo")
    assert.equal(await text("costGoogle"), "$11,450 / mo")
    assert.equal(await text("costMapbox"), "$50,000 / mo")
    assert.equal(await text("costGeocodelm"), "$0 / mo")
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
    assert(csv.includes('"geo_confidence"'))
    await layout()
    await el("batch").evaluate(section => section.scrollIntoView())
    await shot("-batch")
    const tabs = await page.getByRole("tab").all()
    assert.equal(tabs.length, 7)
    for (const tab of tabs) {
      await tab.click()
      assert.equal(await tab.getAttribute("aria-selected"),"true")
      assert((await text("snippet")).length > 60)
    }
    await el("copy").click()
    await wait(() => document.querySelector("#copy").textContent === "Copied")
    await el("copyJSON").click()
    await wait(() => document.querySelector("#copyJSON").textContent === "Copied")
    await page.getByRole("tab",{name:"TypeScript"}).click()
    await el("playground").screenshot({path:join(out,name+"-code.png")})
    await layout()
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
      // Corrupt Cache API entry is evicted and automatically recovered from network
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
    }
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
