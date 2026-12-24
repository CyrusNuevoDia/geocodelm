const TILE = 256
const EXAMPLES = ["55 rue de lille paris", "Mt Pleasant, SC", "mudanjang", "Warschau", "モントリオール", "port st. lucie, fl", "сан франциско", "Cairo, EGY", "- uplands, canada", "Llanfairpwll", "asdfgh qwerty"]
const $ = (id) => document.getElementById(id)
const countryName = new Intl.DisplayNames("en", { type: "region" })
const canvas = $("map"), ctx = canvas.getContext("2d")

const manifest = await (await fetch("packages/manifest.json")).json()
const sizes = Object.keys(manifest.reverse)
const fetched = new Map()

/** Every file of a package as ArrayBuffers, downloaded once. */
function files(direction, size) {
  const { path, files } = manifest[direction][size]
  const key = direction + size
  if (!fetched.has(key))
    fetched.set(key, Promise.all(files.map(async (f) => [f, await (await fetch(`packages/${path}/${f}`)).arrayBuffer()])).then(Object.fromEntries))
  return fetched.get(key)
}
const indexOf = (direction, size) => new URL(`packages/${manifest[direction][size].path}/index.js`, location.href).href
const openHere = async (direction, size) => (await import(indexOf(direction, size))).create(await files(direction, size))

// ---- The view

const view = { x: 0.52, y: 0.36, zoom: 2 }
let width = 0, height = 0, ratio = 1, middle = [0, 0], free = [0, 0]
const worldSize = () => TILE * 2 ** view.zoom
const project = (lat, lng) => {
  const s = Math.sin((lat * Math.PI) / 180)
  return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]
}
const unproject = (x, y) => [(Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, x * 360 - 180]
const toScreen = (x, y) => [(x - view.x) * worldSize() + middle[0], (y - view.y) * worldSize() + middle[1]]
const toWorld = (px, py) => [(px - middle[0]) / worldSize() + view.x, (py - middle[1]) / worldSize() + view.y]

function clamp() {
  view.zoom = Math.min(13, Math.max(Math.log2(Math.max(width, 512) / TILE) - 0.2, view.zoom))
  const edge = height / 2 / worldSize()
  view.y = Math.min(0.86 - Math.min(edge, 0.4), Math.max(0.06 + Math.min(edge, 0.3), view.y))
  view.x -= Math.floor(view.x)
}

let frame = 0
const redraw = () => { frame ||= requestAnimationFrame(() => { frame = 0; draw() }) }

function resize() {
  ratio = Math.min(devicePixelRatio, 2)
  width = innerWidth; height = innerHeight
  canvas.width = width * ratio; canvas.height = height * ratio
  measure()
  clamp(); redraw()
}

/** The panel grows with its answers, and the map stays centred on whatever it leaves free. */
function measure() {
  const panel = $("answers").parentElement.getBoundingClientRect(), beside = panel.width < width * 0.7
  free = beside ? [width - panel.right, height] : [width, panel.top]
  middle = beside ? [(panel.right + width) / 2, height / 2] : [width / 2, panel.top / 2]
}

// ---- Tiles, drawn by workers that hold the package

let painters = [], tiles = new Map(), waiting = [], epoch = 0, here = null, labels = []

async function useSize(size) {
  const mine = ++epoch
  for (const button of $("sizes").children) button.setAttribute("aria-checked", String(button.dataset.size === size))
  $("claim").textContent = `No map data here. A ${size.replace("mb", " MB")} model draws every coast and border by answering “where am I?” for each pixel.`
  const data = await files("reverse", size)
  if (mine !== epoch) return
  painters.forEach((p) => p.worker.terminate())
  const count = Math.max(2, Math.min(6, (navigator.hardwareConcurrency ?? 4) - 2))
  painters = Array.from({ length: count }, () => ({ worker: new Worker("painter.js", { type: "module" }), busy: null }))
  // Old tiles stay on screen until the new model has redrawn them.
  for (const t of tiles.values()) t.stale = true
  for (const p of painters) {
    p.worker.onmessage = (e) => mine === epoch && hear(p, e.data)
    p.worker.postMessage({ type: "open", index: indexOf("reverse", size), files: data })
  }
  here = await openHere("reverse", size)
  if (mine !== epoch) return
  labels = Array.from({ length: here.towns }, (_, id) => here.town(id)).filter((t) => t.population >= 5000).sort((a, b) => b.population - a.population)
  for (const t of labels) [t.x, t.y] = project(t.lat, t.lng)
  redraw()
}

function hear(painter, message) {
  if (message.type === "ready") {
    painter.open = true
    if (painter === painters[0]) painter.worker.postMessage({ type: "survey", width: 720, height: 300 })
  } else if (message.type === "colours") {
    painters.forEach((p) => p.worker.postMessage(message))
    painters.coloured = true
    redraw()
  } else {
    if (message.type === "tile") {
      const t = tiles.get(message.key)
      if (t) { t.bitmap?.close(); t.bitmap = message.bitmap; t.stale = false; t.done = message.done } else message.bitmap.close()
      if (message.done) painter.busy = null
      redraw()
    } else painter.busy = null
    assign()
  }
}

function assign() {
  if (!painters.coloured) return
  for (const p of painters) {
    if (p.busy || !p.open) continue
    const next = waiting.shift()
    if (!next) return
    p.busy = next.key
    p.worker.postMessage({ type: "tile", ...next })
  }
}

function draw() {
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.fillStyle = "#d7e3e4"
  ctx.fillRect(0, 0, width, height)
  drawGraticule()
  const level = Math.max(0, Math.min(13, Math.ceil(view.zoom + Math.log2(ratio) - 0.4))), n = 2 ** level, side = worldSize() / n
  const [left, top] = toWorld(0, 0), [right, bottom] = toWorld(width, height)
  const wanted = []
  for (let y = Math.max(0, Math.floor(top * n)); y <= Math.min(n - 1, Math.floor(bottom * n)); y++)
    for (let x = Math.floor(left * n); x <= Math.floor(right * n); x++) wanted.push({ x, y })
  const unfinished = new Set()
  ctx.imageSmoothingEnabled = true
  for (const { x, y } of wanted) {
    const wrapped = ((x % n) + n) % n, key = `${level}/${wrapped}/${y}`
    const [px, py] = toScreen(x / n, y / n)
    let t = tiles.get(key)
    if (!t) tiles.set(key, (t = {}))
    t.used = performance.now()
    if (!t.bitmap || !t.done) drawParent(level, wrapped, y, px, py, side)
    // Half a pixel of overlap hides seams at fractional zoom.
    if (t.bitmap) ctx.drawImage(t.bitmap, px, py, side + 0.5, side + 0.5)
    if (!t.done || t.stale) unfinished.add(key)
  }
  waiting = [...unfinished].filter((key) => !painters.some((p) => p.busy === key)).map((key) => {
    const [l, x, y] = key.split("/").map(Number)
    return { key, level: l, x, y, far: Math.hypot(...toScreen((x + 0.5) / n, (y + 0.5) / n).map((v, i) => v - middle[i])) }
  }).sort((a, b) => a.far - b.far)
  for (const p of painters) if (p.busy && !unfinished.has(p.busy)) p.worker.postMessage({ type: "cancel", key: p.busy })
  if (tiles.size > 500) for (const [key, t] of [...tiles].sort((a, b) => (a[1].used ?? 0) - (b[1].used ?? 0)).slice(0, 150)) if (!unfinished.has(key)) { t.bitmap?.close(); tiles.delete(key) }
  drawLabels()
  drawPins()
  assign()
}

function drawParent(level, x, y, px, py, side) {
  for (let up = 1; up <= 5 && level - up >= 0; up++) {
    const f = 2 ** up, t = tiles.get(`${level - up}/${Math.floor(x / f)}/${Math.floor(y / f)}`)
    if (!t?.bitmap) continue
    const s = TILE / f
    return ctx.drawImage(t.bitmap, (x % f) * s, (y % f) * s, s, s, px, py, side + 0.5, side + 0.5)
  }
}

function drawGraticule() {
  const step = view.zoom < 4 ? 15 : view.zoom < 6 ? 5 : 1
  ctx.strokeStyle = "rgb(120 141 143 / 0.28)"; ctx.lineWidth = 1; ctx.beginPath()
  const [north, west] = unproject(...toWorld(0, 0)), [south, east] = unproject(...toWorld(width, height))
  for (let lng = Math.ceil(west / step) * step; lng <= east; lng += step) { const [x] = toScreen(...project(0, lng)); ctx.moveTo(x, 0); ctx.lineTo(x, height) }
  for (let lat = Math.ceil(south / step) * step; lat <= Math.min(84, north); lat += step) { const [, y] = toScreen(...project(lat, 0)); ctx.moveTo(0, y); ctx.lineTo(width, y) }
  ctx.stroke()
}

function drawLabels() {
  const boxes = [], most = 70, floor = 4e6 / 2 ** ((view.zoom - 2) * 1.25)
  const panel = $("answers").parentElement.getBoundingClientRect()
  boxes.push([panel.left, panel.top, panel.right, panel.bottom])
  ctx.textBaseline = "middle"; ctx.lineJoin = "round"
  let drawn = 0
  for (const t of labels) {
    if (t.population < floor || drawn >= most) break
    let [x, y] = toScreen(t.x, t.y)
    const w = worldSize()
    x -= Math.round((x - middle[0]) / w) * w
    if (x < -40 || y < 0 || x > width || y > height) continue
    const size = Math.min(17, 11 + Math.max(0, Math.log10(t.population) - 4) * 1.5 + (view.zoom > 6 ? 1 : 0))
    ctx.font = `${t.population > 1e6 ? 600 : 400} ${size}px "Iowan Old Style", Palatino, Georgia, serif`
    const box = [x - 4, y - size * 0.7, x + 8 + ctx.measureText(t.name).width, y + size * 0.7]
    if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue
    boxes.push(box); drawn++
    ctx.fillStyle = "#2b2a27"; ctx.beginPath(); ctx.arc(x, y, 2, 0, 7); ctx.fill()
    ctx.strokeStyle = "rgb(251 248 241 / 0.85)"; ctx.lineWidth = 3
    ctx.strokeText(t.name, x + 6, y); ctx.fillText(t.name, x + 6, y)
  }
}

// ---- Asking about the point under the cursor

let cursor = null
function showHere() {
  const label = $("here")
  if (!cursor || !here) return (label.hidden = true)
  const [lat, lng] = unproject(...toWorld(...cursor))
  const hit = here.reverse(lat, ((((lng + 180) % 360) + 360) % 360) - 180)
  label.hidden = !hit
  if (!hit) return
  label.replaceChildren(hit.city ?? hit.region ?? "", Object.assign(document.createElement("small"), { textContent: [hit.city && hit.region, countryName.of(hit.country)].filter(Boolean).join(", ") }))
  const flip = cursor[0] > width - 300
  label.style.transform = `translate(${cursor[0] + (flip ? -14 : 14)}px, ${Math.min(cursor[1] + 14, height - 60)}px)${flip ? " translateX(-100%)" : ""}`
}

// ---- Moving around

const pointers = new Map()
let flight = 0
function zoomAt(px, py, by) {
  const before = toWorld(px, py)
  view.zoom += by; clamp()
  const after = toWorld(px, py)
  view.x += before[0] - after[0]; view.y += before[1] - after[1]
  clamp(); redraw()
}
canvas.addEventListener("wheel", (e) => { e.preventDefault(); cancelAnimationFrame(flight); zoomAt(e.clientX, e.clientY, -e.deltaY * (e.ctrlKey ? 0.012 : 0.0035)) }, { passive: false })
canvas.addEventListener("pointerdown", (e) => { cancelAnimationFrame(flight); canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]) })
canvas.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") { cursor = [e.clientX, e.clientY]; showHere() }
  const last = pointers.get(e.pointerId)
  if (!last) return
  const now = [e.clientX, e.clientY], other = [...pointers].find(([id]) => id !== e.pointerId)?.[1]
  if (other) zoomAt((now[0] + other[0]) / 2, (now[1] + other[1]) / 2, Math.log2(Math.hypot(now[0] - other[0], now[1] - other[1]) / Math.hypot(last[0] - other[0], last[1] - other[1])))
  else { view.x -= (now[0] - last[0]) / worldSize(); view.y -= (now[1] - last[1]) / worldSize(); clamp(); redraw() }
  pointers.set(e.pointerId, now)
})
for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, (e) => pointers.delete(e.pointerId))
canvas.addEventListener("pointerleave", () => { cursor = null; showHere() })
canvas.addEventListener("dblclick", (e) => fly({ ...view, zoom: view.zoom + 1.5, ...(([x, y]) => ({ x, y }))(toWorld(e.clientX, e.clientY)) }))
canvas.addEventListener("keydown", (e) => {
  const step = 80 / worldSize(), move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
  if (move) { view.x += move[0]; view.y += move[1]; clamp(); redraw() }
  else if (e.key === "+" || e.key === "=") zoomAt(...middle, 0.5)
  else if (e.key === "-") zoomAt(...middle, -0.5)
})

function fly(to) {
  cancelAnimationFrame(flight)
  const from = { ...view }, start = performance.now()
  if (to.x - from.x > 0.5) to.x -= 1
  if (from.x - to.x > 0.5) to.x += 1
  const far = Math.hypot(to.x - from.x, to.y - from.y)
  const dip = Math.max(0, Math.min(from.zoom, to.zoom) - Math.log2(0.9 / Math.max(far, 1e-6)) - 1)
  const time = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700
  const step = (now) => {
    const t = time ? Math.min(1, (now - start) / time) : 1, e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
    view.x = from.x + (to.x - from.x) * e; view.y = from.y + (to.y - from.y) * e
    view.zoom = from.zoom + (to.zoom - from.zoom) * e - Math.sin(Math.PI * e) * dip
    clamp(); draw()
    if (t < 1) flight = requestAnimationFrame(step)
  }
  flight = requestAnimationFrame(step)
}

// ---- Text to places

let finder = null, cutoff = 0, pins = [], asking = 0
const describe = (hit) => [...new Set([hit.name, hit.region, countryName.of(hit.country)])].filter(Boolean).join(", ")

/** Shows every pin at once. Longitudes wrap, so the frame starts after the widest empty gap. */
function framePins() {
  if (!pins.length) return
  const xs = pins.map((p) => p.x).sort((a, b) => a - b), ys = pins.map((p) => p.y)
  const gaps = xs.map((x, i) => (i ? x - xs[i - 1] : x + 1 - xs.at(-1))), start = gaps.indexOf(Math.max(...gaps))
  const wide = 1 - gaps[start], tall = Math.max(...ys) - Math.min(...ys)
  fly({ x: xs[start] + wide / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2, zoom: Math.min(9, Math.log2(Math.min((free[0] - 80) / Math.max(wide, 1e-6), (free[1] - 80) / Math.max(tall, 1e-6)) / TILE)) })
}
function drawPins() {
  for (const p of pins) {
    let [x, y] = toScreen(p.x, p.y)
    x -= Math.round((x - middle[0]) / worldSize()) * worldSize()
    ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fillStyle = "#a63d2f"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#fbf8f1"; ctx.stroke()
  }
}

/** Slow batches are split up, so typing stays smooth however much is pasted. */
async function find() {
  if (!finder) return
  const mine = ++asking, lines = $("text").value.split("\n").map((l) => l.trim()).filter(Boolean)
  const hits = [], began = performance.now()
  let spent = 0
  while (hits.length < lines.length) {
    const slice = performance.now()
    while (hits.length < lines.length && performance.now() - slice < 24) hits.push(finder.forward(lines[hits.length]))
    spent += performance.now() - slice
    if (hits.length < lines.length) { $("status").textContent = `${hits.length.toLocaleString("en")} of ${lines.length.toLocaleString("en")}`; await new Promise((done) => setTimeout(done)) }
    if (mine !== asking) return
  }
  const found = hits.map((hit) => (hit && hit.confidence > cutoff ? hit : null))
  pins = found.filter(Boolean).map((hit) => { const [x, y] = project(hit.lat, hit.lng); return { x, y } })
  $("status").textContent = lines.length ? `${pins.length.toLocaleString("en")} of ${lines.length.toLocaleString("en")} found in ${spent < 1000 ? `${Math.round(spent)} ms` : `${(spent / 1000).toFixed(1)} s`}` : ""
  $("answers").replaceChildren(...lines.slice(0, 500).map((line, i) => {
    const hit = found[i], item = document.createElement("li"), button = document.createElement("button")
    button.append(hit ? describe(hit) : "No match", Object.assign(document.createElement("small"), { textContent: line }))
    button.disabled = !hit
    button.onclick = () => { const [x, y] = project(hit.lat, hit.lng); fly({ x, y, zoom: 9 }) }
    item.append(button)
    return item
  }))
  measure(); redraw()
  framePins()
}

let typing
$("text").value = EXAMPLES.join("\n")
$("text").addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(find, 120) })
for (const type of ["dragover", "drop"]) addEventListener(type, (e) => e.preventDefault())
addEventListener("drop", async (e) => { const file = e.dataTransfer.files[0]; if (file) { $("text").value = await file.text(); find() } })

$("sizes").append(...sizes.map((size) => Object.assign(document.createElement("button"), { textContent: size.replace("mb", " MB"), onclick: () => useSize(size), role: "radio" })))
sizes.forEach((size, i) => ($("sizes").children[i].dataset.size = size))
$("sizes").hidden = sizes.length < 2
addEventListener("resize", resize)
resize()
const best = sizes.includes("5mb") ? "5mb" : sizes[0]
useSize(best)
const forwardSizes = Object.keys(manifest.forward ?? {})
if (forwardSizes.length) {
  const size = forwardSizes.includes("5mb") ? "5mb" : forwardSizes[0]
  cutoff = manifest.forward[size].cutoff
  finder = await openHere("forward", size)
  find()
}
