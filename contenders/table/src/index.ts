import { readFileSync } from "node:fs"
import { decodeRank } from "./code.ts"
import { fold, spellings } from "./fold.ts"
import { fromCell } from "./grid.ts"
import { hashKey, ribbon } from "./ribbon.ts"

export type Hit = { lat: number; lng: number; name: string; region: string; country: string; confidence: number }

const countryNames = new Intl.DisplayNames("en", { type: "region" })
const HIDDEN_PRINTS = 12
export const printsFor = (text: string, named: boolean) => (named ? HIDDEN_PRINTS : /^[\p{Script=Latin}\p{N} ]*$/u.test(text) ? 7 : 5)
const RAD = Math.PI / 180

export function open(file = new URL("places.bin", import.meta.url)) {
  const bytes = readFileSync(file)
  const header = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 24))
  const [count, bits, namesLength, regionsLength, cellsLength, codesLength] = header
  let at = 24
  const section = (length: number) => bytes.subarray(at, (at += length))
  const names = section(namesLength).toString("utf8").split("\n")
  const regions = section(regionsLength).toString("utf8").split("\n").map((line) => {
    const [country, code, name, size] = line.split("\t")
    return { country, code, name, size: +size, hints: new Set([code, name, country, countryNames.of(country) ?? ""].map(fold)) }
  })
  const cells = section(cellsLength)
  const populations = section(count)
  const codes = section(codesLength).toString("utf8").split(",")

  const lats = new Float32Array(count)
  const lngs = new Float32Array(count)
  const regionOf = new Uint16Array(count)
  const byName = new Map<string, number[]>()
  for (let r = 0, i = 0, c = 0; r < regions.length; r++) {
    let cell = 0
    for (const end = i + regions[r].size; i < end; i++) {
      let scale = 1
      let byte: number
      do {
        byte = cells[c++]
        cell += (byte & 127) * scale
        scale *= 128
      } while (byte > 127)
      ;[lats[i], lngs[i]] = fromCell(cell, bits)
      regionOf[i] = r
      for (const key of spellings(names[i])) {
        const same = byName.get(key)
        if (same) same.push(i)
        else byName.set(key, [i])
      }
    }
  }

  // Places bucketed by whole degree, for reverse lookups.
  const bucket = (lat: number, lng: number) => Math.floor(lat + 90) * 360 + (((Math.floor(lng + 180) % 360) + 360) % 360)
  const starts = new Uint32Array(180 * 360 + 1)
  for (let i = 0; i < count; i++) starts[bucket(lats[i], lngs[i]) + 1]++
  for (let b = 0; b < starts.length - 1; b++) starts[b + 1] += starts[b]
  const members = new Uint32Array(count)
  const filled = starts.slice()
  for (let i = 0; i < count; i++) members[filled[bucket(lats[i], lngs[i])]++] = i

  const tableBytes = readFileSync(new URL("aliases.bin", file))
  const lookUp = ribbon(new Uint32Array(tableBytes.buffer.slice(tableBytes.byteOffset, tableBytes.byteOffset + tableBytes.length)))
  // Stable, so places with equal populations keep their stored order, as in the build.
  const byRank = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => populations[b] - populations[a] || a - b)

  /** The place a stored alias stands for, if `prints` check bits agree. */
  function alias(text: string, prints: number): number | undefined {
    const key = hashKey(text)
    let n = 0
    while (n < prints) if (lookUp(key, n++)) return
    return byRank[decodeRank(() => lookUp(key, n++), codes)]
  }

  const hit = (i: number, confidence: number): Hit => {
    const { country, name } = regions[regionOf[i]]
    return { lat: lats[i], lng: lngs[i], name: names[i], region: name, country, confidence }
  }

  function find(name: string, hints: string[]): number | undefined {
    const matches = byName.get(name)?.filter((i) => hints.every((h) => regions[regionOf[i]].hints.has(h)))
    return matches?.reduce((best, i) => (populations[i] > populations[best] ? i : best), matches[0])
  }

  return {
    /** "Paris", "Springfield, IL" or "springfield illinois". */
    forward(query: string): Hit | null {
      const [name, ...hints] = query.split(",").map(fold)
      const direct = find(name, hints)
      const whole = fold(query)
      const other = alias(whole, printsFor(whole, direct !== undefined))
      if (other !== undefined && (direct === undefined || populations[other] > populations[direct])) return hit(other, 0.8)
      if (direct !== undefined) return hit(direct, 1)
      const words = name.split(" ")
      for (let k = words.length - 1; k > 0; k--) {
        const i = find(words.slice(0, k).join(" "), [words.slice(k).join(" "), ...hints])
        if (i !== undefined) return hit(i, 0.9)
      }
      return null
    },

    /** Nearest place to a point. */
    reverse(lat: number, lng: number): Hit | null {
      const shrink = Math.max(Math.cos(lat * RAD), 0.01)
      let best = -1
      let bestSquared = Infinity
      for (let ring = 0; ring <= 180; ring++) {
        // Everything outside the rings searched so far is at least this far away, in degrees of latitude.
        if (best >= 0 && bestSquared <= ((ring - 1) * shrink) ** 2) break
        for (let dy = -ring; dy <= ring; dy++) {
          const row = Math.floor(lat) + dy
          if (row < -90 || row > 89) continue
          for (let dx = -ring; dx <= ring; dx += Math.abs(dy) === ring ? 1 : 2 * ring || 1) {
            const b = bucket(row, Math.floor(lng) + dx)
            for (let m = starts[b]; m < starts[b + 1]; m++) {
              const i = members[m]
              const east = ((((lngs[i] - lng + 540) % 360) + 360) % 360) - 180
              const squared = (lats[i] - lat) ** 2 + (east * shrink) ** 2
              if (squared < bestSquared) [best, bestSquared] = [i, squared]
            }
          }
        }
      }
      return best < 0 ? null : hit(best, 1)
    },
  }
}
