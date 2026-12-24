// Why unseen Latin names fail. Validation names of half A only, on a package that never stored them.
import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { spawn } from "node:child_process"
import { distanceKm } from "../../bench/places.ts"
import { fold, random } from "../../bench/noise.ts"
import { loadPlaces } from "../../forward/both/places.ts"
const SHARDS = 8, shard = process.argv[2], out = "/tmp/unseen"
if (shard === undefined) {
  await Promise.all(Array.from({ length: SHARDS }, (_, i) => new Promise((d) => spawn(process.execPath, ["--max-old-space-size=6000", import.meta.filename, String(i)], { stdio: "inherit" }).on("exit", d))))
  const rows = Array.from({ length: SHARDS }, (_, i) => JSON.parse(readFileSync(`${out}.${i}.json`, "utf8"))).flat()
  for (const sample of ["even", "weighted"]) {
    const part = rows.filter((r) => r.sample === sample), table: Record<string, any> = {}
    for (const why of ["all", ...new Set(part.map((r) => r.why))]) { const t = part.filter((r) => why === "all" || r.why === why); table[why] = { share: +(100 * t.length / part.length).toFixed(1), "first right": +(100 * t.filter((r) => r.right).length / t.length).toFixed(1), "in the list": +(100 * t.filter((r) => r.found).length / t.length).toFixed(1), "points lost": +(100 * t.filter((r) => !r.right).length / part.length).toFixed(1) } }
    console.log(sample, part.length); console.table(table)
    for (const why of new Set(part.map((r) => r.why))) console.log(`${why}:`, part.filter((r) => r.why === why && !r.right).slice(0, 12).map((r) => `${r.text} = ${r.truth} (got ${r.got}${r.found ? ", listed" : ""})`).join(" ; "))
  }
  process.exit()
}
const { places, aliases } = loadPlaces(), W = new URL("../../forward/lab/work/", import.meta.url)
const bin = (n: string, T: any) => { const b = readFileSync(new URL(n, W)); return new T(b.buffer, b.byteOffset, b.length / T.BYTES_PER_ELEMENT) }
const kind = bin("validation.kind.bin", Int32Array), place = bin("validation.place.bin", Int32Array), tokens = bin("validation.tokens.bin", Int16Array), texts = readFileSync(new URL("validation.txt", W), "utf8").split("\n"), wide = tokens.length / kind.length
const inA = (i: number) => { const row = tokens.subarray(i * wide, (i + 1) * wide); let n = 0; for (const x of row) n += +(x !== 0); return createHash("sha256").update("half:").update(Buffer.from(row.buffer, row.byteOffset, n * 2)).digest()[0] < 128 }
const next = random("why unseen"), rows: number[] = []; for (let i = 0; i < kind.length; i++) if (kind[i] === 1 && inA(i)) rows.push(i)
const draw = (w: (i: number) => number) => rows.map((i) => [Math.log(next()) / w(i), i]).sort((a, b) => b[0] - a[0]).slice(0, 2000).map(([, i]) => i)
const picked = [...draw(() => 1).map((i) => ["even", i] as const), ...draw((i) => places[place[i]].population + 1).map((i) => ["weighted", i] as const)]
if (shard === "0") console.log(rows.length, "unseen Latin names in half A;", wide, "ids wide")
// Stored names, without the validation ones.
const hidden = new Set<string>(); for (let i = 0; i < kind.length; i++) if (kind[i] <= 2) hidden.add(`${place[i]}|${texts[i]}`)
const own = new Map<number, Set<string>>(), who = new Map<string, number[]>()
const put = (p: number, n: string) => { if (!n || hidden.has(`${p}|${n}`)) return; own.get(p)?.add(n) ?? own.set(p, new Set([n])); who.get(n)?.push(p) ?? who.set(n, [p]) }
places.forEach((p, i) => { put(i, fold(p.name)); put(i, fold(p.ascii)) }); const byId = new Map(places.map((p, i) => [p.id, i])); for (const a of aliases as any[]) put(a.place ?? byId.get(a.id)!, fold(a.text))
const roman = new Map<number, Set<string>>(); const trainText = readFileSync(new URL("train.txt", W), "utf8").split("\n"), trainPlace = bin("train.place.bin", Int32Array)
for (const l of readFileSync(new URL("romanised.tsv", W), "utf8").trim().split("\n")) { const [r, ...s] = l.split("\t"); const p = trainPlace[+r]; for (const x of s) roman.get(p)?.add(fold(x)) ?? roman.set(p, new Set([fold(x)])) }
const edits = (a: string, b: string) => { let d = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let last = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, last + +(a[i - 1] !== b[j - 1])); last = t } } return d[b.length] }
// This trial build came without its judge, so it is handed the one fitted on it.
const dist = new URL("../../forward/both/work/v3fit/dist/", import.meta.url), raw = (file: URL) => { const b = readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }
const names = ["aliases.txt", "chinese.txt", "engine.wasm", "kernel.wasm", "memory.bin", "nibbles.wasm", "places.bin", "weights.bin"]
const g = await (await import(new URL("index.js", dist).href)).create({ ...Object.fromEntries(names.map((n) => [n, raw(new URL(n, dist))])), "judge.json": raw(new URL("../../data/unseen/judge.json", import.meta.url)) })
const result = picked.filter((_, i) => i % SHARDS === +shard).map(([sample, i]) => {
  const text = texts[i], p = place[i], t = places[p], near = (x: any) => distanceKm(x.lat, x.lng, t.lat, t.lng) <= 25, h = g.forward(text), seen = g.consider?.(text)
  const others = (who.get(text) ?? []).filter((q) => !near(places[q])), names = [...(own.get(p) ?? [])], best = Math.min(...names.map((n) => edits(text, n) / Math.max(text.length, n.length)))
  const words = text.split(" ").filter((w) => w.length > 2)
  const why = others.some((q) => places[q].population >= t.population) ? "bears the name of a larger place" : /^[a-z]{3}$/.test(text) ? "three letters, often an airport code" : roman.get(p)?.has(text) ? "romanised from a stored name" : best <= 0.2 ? "one or two letters off a stored name" : words.length > 1 && words.some((w) => names.some((n) => ` ${n} `.includes(` ${w} `))) ? "shares a word with a stored name" : best <= 0.45 ? "somewhat like a stored name" : "a different word"
  return { sample, text, truth: `${t.name}, ${t.country}`, got: h ? `${h.name}, ${h.country}` : "nothing", right: !!h && near(h), found: !!seen?.places.some((q: number) => near(places[q])), why }
})
writeFileSync(`${out}.${shard}.json`, JSON.stringify(result))
