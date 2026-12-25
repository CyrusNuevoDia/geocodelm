// Opens the page as it will be served, tries its controls and takes pictures. node page/look.mjs <out dir>
import { createServer } from "node:http"
import { readFile, mkdir } from "node:fs/promises"
import { extname, resolve } from "node:path"
import { createRequire } from "node:module"
const { chromium } = createRequire(import.meta.url)("playwright")
const out = process.argv[2], root = resolve(import.meta.dirname, "..")
await mkdir(out, { recursive: true })
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png", ".txt": "text/plain" }
const file = (p) => (p === "/geocodelm.js" || p.startsWith("/files/") ? `${root}/data/page/site${p}` : `${root}/page/${p === "/" ? "index.html" : p.slice(1)}`)
const server = createServer(async (q, r) => { const p = new URL(q.url, "http://x").pathname, b = await readFile(file(p)).catch(() => null); r.writeHead(b ? 200 : 404, { "content-type": TYPES[extname(file(p))] ?? "application/octet-stream" }).end(b) }).listen(8790)
const browser = await chromium.launch()
await Promise.all([[1440, 900, "light"], [720, 900, "light"], [375, 780, "light"], [1440, 900, "dark"]].map(async ([width, height, colorScheme]) => {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme }), name = `${width}-${colorScheme}`, card = () => page.locator("#card").innerText().then((t) => t.replaceAll("\n", " | "))
  page.on("console", (m) => m.type() === "error" && console.log(name, "console:", m.text())); page.on("pageerror", (e) => console.log(name, "error:", e.message))
  await page.goto("http://localhost:8790/"); await page.waitForFunction(() => /nswered in|blocked/.test(document.querySelector("#card").innerText), null, { timeout: 40000 })
  await page.screenshot({ path: `${out}/${name}.png` }); console.log(name, "opens with", await card())
  if (width === 1440 && colorScheme === "light") console.log("first search downloads:", await page.evaluate(async () => (await import("/geocodelm.js")).loaded.filter((f) => !f.name.startsWith("reverse-")).map((f) => `${f.name} ${Math.round(f.bytes / 1000)}`).join(", ")), "KB")
  console.log(name, "wider than the screen:", await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth))
  const buttons = page.locator("#tries button")
  const settled = (text) => page.waitForFunction((t) => { const c = document.querySelector("#card").innerText; return c.includes(t) && /nswered in|didn’t load/.test(c) }, text, { timeout: 30000 })
  for (let i = 0; i < await buttons.count(); i++) { await buttons.nth(i).click(); await settled(await buttons.nth(i).innerText()); console.log(name, await card()) }
  await buttons.nth(1).click(); await settled(await buttons.nth(1).innerText()); await page.screenshot({ path: `${out}/${name}-near.png` })
  const box = await page.locator("#world").boundingBox()
  await page.mouse.click(box.x + box.width * .6, box.y + box.height * .3); await page.waitForTimeout(300); console.log(name, "click:", await card())
  await page.mouse.move(box.x + 200, box.y + 100); await page.mouse.down(); await page.mouse.move(box.x + 290, box.y + 130, { steps: 4 }); await page.mouse.up(); console.log(name, "after a drag, card unchanged:", await card())
  for (const id of ["closer", "wider", "wider", "all"]) await page.click(`#${id}`)
  await page.fill("#text", "zzzz".repeat(400)); await page.press("#text", "Enter"); await page.waitForTimeout(800); console.log(name, "long:", (await card()).slice(-90)); await page.fill("#text", " "); await page.press("#text", "Enter")
  await page.fill("#text", "San Fransisco CA"); await page.press("#text", "Enter"); await settled("San Fransisco CA"); await page.click("#all")
  await page.screenshot({ path: `${out}/${name}-full.png`, fullPage: true })
  await page.locator(".how").screenshot({ path: `${out}/${name}-code.png` }); console.log(name, "code wider than its box:", await page.evaluate(() => [...document.querySelectorAll("pre")].map((p) => p.scrollWidth - p.clientWidth)))
}))
await browser.close(); server.close()
