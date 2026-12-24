// node page/draw.ts <out dir>   Draws the page's world map by asking the reverse package about every pixel, and tries its example searches.
import { deflateSync } from "node:zlib"
import { mkdirSync, writeFileSync } from "node:fs"
const out = process.argv[2]
mkdirSync(out, { recursive: true })
const { open } = await import("../data/page/reverse/index.js")
const reverse = await open()
// Equal steps of longitude and latitude, 84 north to 56 south.
const W = 2160, TOP = 84, H = 840
const lats = new Float64Array(W * H), lngs = new Float64Array(W * H)
for (let i = 0; i < W * H; i++) { lngs[i] = ((i % W) + 0.5) / 6 - 180; lats[i] = TOP - (Math.floor(i / W) + 0.5) / 6 }
const began = performance.now()
const { country } = reverse.label(lats, lngs)
console.log("points", W * H, "ms", Math.round(performance.now() - began))
const LAND = [[247, 211, 88], [241, 160, 178], [164, 205, 116], [244, 168, 98], [184, 163, 214], [250, 232, 160], [226, 126, 112]]
const touching = new Map<number, Set<number>>()
for (let i = 0; i < country.length; i++) for (const j of [1, 2, 3, W, 2 * W, 3 * W].map((s) => i + s)) {
  const [a, b] = [country[i], country[j]]
  if (a < 0 || b === undefined || b < 0 || a === b) continue
  for (const [p, q] of [[a, b], [b, a]]) (touching.get(p) ?? touching.set(p, new Set()).get(p)!).add(q)
}
const colours: number[] = []
for (const [id, near] of [...touching].sort((a, b) => b[1].size - a[1].size)) {
  const used = new Set([...near].map((n) => colours[n]))
  colours[id] = LAND.map((_, c) => (c + id) % LAND.length).find((c) => !used.has(c)) ?? id % LAND.length
}
writeFileSync(`${out}/colours.txt`, Array.from(colours, (c, id) => c ?? id % LAND.length).join(""))
const raw = Buffer.alloc((W + 1) * H)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = y * W + x, c = country[p]
  const edge = (x + 1 < W && country[p + 1] !== c) || (y + 1 < H && country[p + W] !== c)
  raw[y * (W + 1) + x + 1] = c < 0 ? 0 : edge ? 1 : 2 + (colours[c] ?? c % LAND.length)
}
const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc = (b: Buffer) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0 }
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(8); n.writeUInt32BE(data.length); n.writeUInt32BE(crc(body), 4); return Buffer.concat([n.subarray(0, 4), body, n.subarray(4)]) }
const head = Buffer.alloc(13); head.writeUInt32BE(W); head.writeUInt32BE(H, 4); head.set([8, 3, 0, 0, 0], 8)
writeFileSync(`${out}/world.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("PLTE", Buffer.from([[0, 0, 0], [58, 52, 66], ...LAND].flat())), chunk("tRNS", Buffer.from([0])), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]))
const asked = ["San Fransisco CA", "NYC", "Muenchen", "北京", "الرياض", "서울특별시", "Санкт-Петербург", "Constantinople", "Paris, Texas", "17 rue de la banque, 75002 paris", "123 Main St, Peoria, IL 61602", "sao paolo brasil", "Bombay", "Los Angelos", "東京都新宿区", "Springfield, Illinois", "pop-up store in Kreuzberg Berlin", "asdfgh", "N/A", "remote", "Bavaria", "90210"]
for (const size of ["1mb", "2mb", "5mb"]) {
  const t = performance.now(), forward = await (await import(`../forward/table/${size}/dist/index.js`)).open(), opened = performance.now() - t
  console.log(`== ${size} opened in ${Math.round(opened)} ms`)
  for (const q of asked) { const s = performance.now(), h = forward.forward(q); console.log(q, "->", h && `${h.name}, ${h.region}, ${h.country} ${h.confidence.toFixed(2)}`, `${(performance.now() - s).toFixed(1)} ms`) }
}
for (const [a, b] of [[35.6595, 139.7005], [40.758, -73.9855], [51.4412, 4.9292], [-22.95, -43.21], [0, -140], [27.988, 86.925]]) console.log(a, b, JSON.stringify(reverse.reverse(a, b)))
