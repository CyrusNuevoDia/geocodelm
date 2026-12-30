// node --max-old-space-size=6000 models/router/build/known.ts <router.bin> <KB>[,<KB>...] : what the router knows by heart, to datasets/packs/router/known-<KB>.bin:
// the postcodes of build/codes.ts, then as many names as fit in that many KB after brotli. <router.bin> is an earlier router. A name earns its place by how much it would improve
// that router's answer to the name alone, times how often it's likely to be asked, for each byte it takes.
//
//   u32 length of the postcodes, the postcodes, u32 power of the number of buckets, u32 rows, u8 rows in each bucket, then for all rows:
//   u8 low part of the print, u4 high part, u8 country, u8 share of the name's people as 2 * -log2
//
// With shard=<i> it's one of the 16 processes that weigh the names.
import { spawn } from "node:child_process"
import { createReadStream, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { brotliCompressSync } from "node:zlib"
import { openRouter } from "../src/index.ts"
import { hash } from "../src/text.ts"

const [path, want, ...more] = process.argv.slice(2)
const o = { shard: "", ask: "0.6", least: "1500", ...Object.fromEntries(more.map((a) => a.split("="))) } as Record<string, string>
const OF = 16, D = "datasets/packs/router"
// How far each kind of name counts: countries, regions, districts, towns, nearby areas, sights, airports' codes.
const TRUST: Record<string, number> = { C: 3, R: 1, D: 0.7, P: 1, A: 0.6, S: 0.05, X: 0 }

if (o.shard) {
  const model = readFileSync(path)
  const { read } = openRouter(new Uint8Array(model).buffer)
  const idOf = new Map(Array.from({ length: new Uint32Array(new Uint8Array(model).buffer, 0, 8)[5] }, (_, i) => [model.toString("latin1", 64 + i * 2, 66 + i * 2), i]))
  const names = new Map<string, Map<number, number>>()
  for await (const line of createInterface({ input: createReadStream(`${D}/names.tsv`) })) {
    const [name, kind, list] = line.split("\t")
    if (hash(name, 7) % OF !== +o.shard || !TRUST[kind] || (kind === "S" && name.includes(" ") && name.length > 24)) continue
    const people = names.get(name) ?? names.set(name, new Map()).get(name)!
    for (const pair of list.split(" ")) {
      const c = idOf.get(pair.slice(0, 2))
      if (c !== undefined) people.set(c, (people.get(c) ?? 0) + 2 ** (+pair.slice(3) / 4) * TRUST[kind])
    }
  }
  // Each row: worth, hash, how many countries, then country and share for each.
  const rows: number[] = []
  for (const [name, people] of names) {
    if (/^[\p{Nd} ]*$/u.test(name) || name.split(" ").length > 6 || (name.length < 3 && /^[a-z]/.test(name))) continue
    const all = [...people].sort((a, b) => b[1] - a[1])
    const total = all.reduce((sum, [, n]) => sum + n, 0)
    if (total < +o.least) continue // it would never earn its bytes, and reading all 11 million takes minutes
    const kept = all.slice(0, 5).filter(([, n]) => n / total > 0.02)
    const scores = read(name)
    const top = Math.max(...scores)
    const sum = scores.reduce((a, s) => a + Math.exp(s - top), 0)
    const gain = kept.reduce((a, [c, n]) => a + (n / total) * (Math.log((0.98 * n) / total) - Math.max(-14, scores[c + 1] - top - Math.log(sum))), 0)
    if (gain < 0.05) continue
    rows.push((gain * total ** +o.ask) / (1.2 + kept.length), hash(name, 99), kept.length)
    for (let i = 0; i < 5; i++) rows.push(i < kept.length ? kept[i][0] : 0, i < kept.length ? Math.round(-2 * Math.log2(kept[i][1] / total)) : 0)
  }
  writeFileSync(`/tmp/names-${o.shard}`, new Uint8Array(Float64Array.from(rows).buffer))
  process.exit()
}

await Promise.all(Array.from({ length: OF }, (_, i) => new Promise<void>((done, fail) => {
  spawn(process.execPath, ["--max-old-space-size=5000", import.meta.filename, path, want, ...more, `shard=${i}`], { stdio: "inherit" }).on("exit", (code) => (code ? fail(Error(`shard ${i}`)) : done()))
})))
const WIDTH = 13
const all = Array.from({ length: OF }, (_, i) => new Float64Array(new Uint8Array(readFileSync(`/tmp/names-${i}`)).buffer))
  .flatMap((s) => Array.from({ length: s.length / WIDTH }, (_, i) => s.subarray(i * WIDTH, (i + 1) * WIDTH))).sort((a, b) => b[0] - a[0])
const codes = readFileSync(`${D}/codes.bin`)
const whole = (n: number) => new Uint8Array(Uint32Array.of(n).buffer)
function file(count: number) {
  const rows: [hash: number, country: number, share: number][] = []
  for (const row of all.slice(0, count)) for (let k = 0; k < row[2]; k++) rows.push([row[1], row[3 + k * 2], row[4 + k * 2]])
  const power = Math.max(1, Math.round(Math.log2(Math.max(2, rows.length / 2))))
  const bucket = (h: number) => h >>> (32 - power)
  rows.sort((a, b) => bucket(a[0]) - bucket(b[0]) || (a[0] & 4095) - (b[0] & 4095) || a[2] - b[2])
  const counts = new Uint8Array(2 ** power), high = new Uint8Array((rows.length + 1) >> 1)
  rows.forEach(([h], i) => { counts[bucket(h)]++; high[i >> 1] |= ((h >> 8) & 15) << ((i & 1) * 4) })
  return Buffer.concat([whole(power), whole(rows.length), counts, Uint8Array.from(rows, ([h]) => h & 255), high, Uint8Array.from(rows, (r) => r[1]), Uint8Array.from(rows, (r) => r[2])])
}
for (const kb of want.split(",").map(Number)) {
  let low = 0, high = all.length
  while (high - low > 1000) {
    const mid = (low + high) >> 1
    if (brotliCompressSync(file(mid)).length <= kb * 1000) low = mid
    else high = mid
  }
  const names = file(low)
  writeFileSync(`${D}/known-${kb}.bin`, Buffer.concat([whole(codes.length), codes, names]))
  console.log(`known-${kb}.bin: ${low} of ${all.length} names that would help, ${names.length} bytes, ${brotliCompressSync(names).length} after brotli, and ${brotliCompressSync(codes).length} for the postcodes`)
}
