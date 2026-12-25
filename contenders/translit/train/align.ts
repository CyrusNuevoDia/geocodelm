// Hard-target EM alignment of aliases to Latin names: which aliases are transliterations, and what each letter becomes.
import { readFileSync, writeFileSync } from "node:fs"
import { fold, keyOf } from "../src/fold.ts"

const DATA = new URL("../../../data/train/", import.meta.url)
export const read = (file: string) => readFileSync(new URL(file, DATA), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))

const MAX_T = 6
const MAIN = 0.95 // nats per symbol up to which an alias counts as a spelling of the main name
const BAND = 4 // how far, in letters, an alignment may stray from the diagonal
const HAN = /\p{Script=Han}/u
const LETTER = (c: number) => (c < 97 ? c - 47 : c - 86) // 0-9 -> 1-10, a-z -> 11-36

export type Pair = { id: number; source: string; target: string; score: number }

export function align(aliases: { id: number; text: string }[], places: { id: number; name: string }[], rounds = 6) {
  const names = new Map(places.map((p) => [p.id, new Set([keyOf(p.name)])]))
  for (const a of aliases) if (/^[\p{Script=Latin}\P{L}]+$/u.test(a.text)) names.get(a.id)?.add(keyOf(a.text))
  const symbols = new Map<string, number>()
  const pairs: { id: number; source: string; latin: boolean; s: Int32Array; targets: string[]; best: number; score: number }[] = []
  for (const a of aliases) {
    const source = fold(a.text)
    const own = keyOf(a.text)
    const chars = [...source]
    if (!source || chars.length > 48 || !names.has(a.id)) continue
    const latin = !/[^\x00-\x7f]/.test(source)
    const s = Int32Array.from(chars, (c) => symbols.get(c) ?? (symbols.set(c, symbols.size), symbols.size - 1))
    const all = [...names.get(a.id)!].filter((t, i) => t && t.length <= 48 && (i === 0 || (t !== own && !latin))).slice(0, 12)
    if (all.length) pairs.push({ id: a.id, source, latin, s, targets: all, best: 0, score: 0 })
  }
  const list = [...symbols.keys()]
  const maxT = Int32Array.from(list, (c) => (HAN.test(c) ? MAX_T : c === " " ? 1 : 3))
  const SIZE = 1 << 24
  const keys = new Float64Array(SIZE).fill(-1)
  const cost = new Float32Array(SIZE)
  const count = new Float64Array(SIZE)
  // -log P(chunk | symbol) before any data: letters cost more the longer the chunk is.
  const slot = (symbol: number, chunk: number) => {
    const key = symbol * 37 ** 6 + chunk
    let at = (Math.imul(symbol + 1, 0x9e3779b1) ^ Math.imul(chunk + 7, 0x85ebca6b) ^ Math.floor(chunk / 65536)) & (SIZE - 1)
    while (keys[at] !== key) {
      if (keys[at] < 0) {
        keys[at] = key
        cost[at] = 9
        return at
      }
      at = (at + 1) & (SIZE - 1)
    }
    return at
  }
  const totals = new Float64Array(list.length)
  const fw = new Float64Array(64 * 64)
  const bw = new Float64Array(64 * 64)
  const slots = new Int32Array(64 * 64 * (MAX_T + 1))
  const W = 64

  function lattice(s: Int32Array, target: string, round: number) {
    const n = s.length
    const m = target.length
    const t = Array.from(target, (c) => LETTER(c.charCodeAt(0)))
    fw.fill(0, 0, (n + 1) * W)
    fw[0] = 1
    for (let i = 0; i < n; i++)
      for (let j = 0; j <= m; j++) {
        const p = fw[i * W + j]
        if (!p || Math.abs(j - (i * m) / n) > BAND) continue
        let chunk = 0
        for (let k = 0; k <= maxT[s[i]] && j + k <= m; k++) {
          if (k) chunk = chunk * 37 + t[j + k - 1]
          if (round === 0) fw[(i + 1) * W + j + k] += p * Math.exp(-2 * k - (k ? 0 : 3))
          else {
            const at = slot(s[i], chunk)
            slots[(i * W + j) * (MAX_T + 1) + k] = at
            fw[(i + 1) * W + j + k] += p * Math.exp(-cost[at])
          }
        }
      }
    return fw[n * W + m]
  }

  for (let round = 0; round < rounds; round++) {
    count.fill(0)
    totals.fill(0)
    let sum = 0
    let used = 0
    for (const [i, pair] of pairs.entries()) {
      if (round < rounds - 1 && pair.latin && i % 4 !== round % 4) continue
      const n = pair.s.length
      if (round === 2 || round === rounds - 1) {
        // Small places are stored under their main name only, so aim for it unless it plainly is another word.
        pair.best = 0
        pair.score = -Math.log(lattice(pair.s, pair.targets[0], round) || 1e-300)
        if (pair.score > MAIN * (n + pair.targets[0].length))
          pair.targets.forEach((t, k) => {
            const c = k ? -Math.log(lattice(pair.s, t, round) || 1e-300) + 4 : pair.score
            if (c < pair.score) [pair.score, pair.best] = [c, k]
          })
      }
      const target = pair.targets[pair.best]
      const m = target.length
      const total = lattice(pair.s, target, round)
      if (!(total > 1e-290)) continue
      const per = -Math.log(total) / (n + m)
      if (round > 0 && per > (round < 3 ? 1.6 : 1.1)) continue
      sum += per
      used++
      bw.fill(0, 0, (n + 1) * W)
      bw[n * W + m] = 1
      const t = Array.from(target, (c) => LETTER(c.charCodeAt(0)))
      for (let i = n - 1; i >= 0; i--)
        for (let j = 0; j <= m; j++) {
          const f = fw[i * W + j]
          if (!f || Math.abs(j - (i * m) / n) > BAND) continue
          let chunk = 0
          let b = 0
          for (let k = 0; k <= maxT[pair.s[i]] && j + k <= m; k++) {
            if (k) chunk = chunk * 37 + t[j + k - 1]
            const ahead = bw[(i + 1) * W + j + k]
            if (!ahead) continue
            const at = round === 0 ? slot(pair.s[i], chunk) : slots[(i * W + j) * (MAX_T + 1) + k]
            const p = round === 0 ? Math.exp(-2 * k - (k ? 0 : 3)) : Math.exp(-cost[at])
            b += p * ahead
            const c = (f * p * ahead) / total
            count[at] += c
            totals[pair.s[i]] += c
          }
          bw[i * W + j] = b
        }
    }
    for (let at = 0; at < SIZE; at++)
      if (keys[at] >= 0) {
        const symbol = Math.floor(keys[at] / 37 ** 6)
        cost[at] = -Math.log((count[at] + 1e-3) / (totals[symbol] + 1))
      }
    console.error(`round ${round}: ${used}/${pairs.length} pairs, ${(sum / used).toFixed(3)} nats per symbol`)
  }
  const spell = (chunk: number): string => (chunk ? spell(Math.floor(chunk / 37)) + "?0123456789abcdefghijklmnopqrstuvwxyz"[chunk % 37] : "")
  const rules: { source: string; target: string; cost: number; count: number }[] = []
  for (let at = 0; at < SIZE; at++)
    if (keys[at] >= 0 && count[at] > 0.5) {
      const symbol = Math.floor(keys[at] / 37 ** 6)
      rules.push({ source: list[symbol], target: spell(keys[at] % 37 ** 6), cost: cost[at], count: count[at] })
    }
  return {
    rules,
    pairs: pairs.map((p): Pair => ({ id: p.id, source: p.source, target: p.targets[p.best], score: p.score / (p.s.length + p.targets[p.best].length) })),
  }
}

if (import.meta.main) {
  const [out, heldFile] = process.argv.slice(2)
  const held = new Set(heldFile ? JSON.parse(readFileSync(heldFile, "utf8")).held.map(([id, text]: [number, string]) => id + text) : [])
  const aliases = read("aliases.jsonl").filter((a) => !held.has(a.id + a.text))
  const { rules, pairs } = align(aliases, read("places.jsonl"))
  writeFileSync(`${out}/rules.json`, JSON.stringify(rules))
  writeFileSync(`${out}/pairs.jsonl`, pairs.map((p) => JSON.stringify([p.id, p.source, p.target, +p.score.toFixed(3)])).join("\n"))
}
