import { answersFor, isWithin } from "./areas.ts"
import { ENDING, stem, type Area, type Data } from "./data.ts"

/** An area found in the text. `whole` is false where the name stands without its ending, and `swapped` where it has another one (即墨市 for 即墨区). */
type Match = { area: Area; start: number; end: number; whole: boolean; swapped: boolean; score: number }
type Chain = { last: Match; before?: Chain; score: number; levels: number; first: number }
type Reading = { chains: Chain[]; chars: string[]; from: number; starts: number[]; ends: number[] }

const SEPARATOR = /[\s,，、.。·・/|;；:：()（）「」\-－‐–—]/u
/** Reading stops here. Nobody writes a longer chain. */
const REACH = 48
const LONGEST_NAME = 16
/** Cost of each character between two parts, or before the first. */
const SKIPPED = 0.7
/** 南京路 is a street, not Nanjing. */
const STREET = /^(?:[东西南北中一二三四]?[路街巷弄]|大道|大街|大马路|站|駅|大学|大学)/u

export function openHan({ areas, fold }: Data) {
  const folded = (text: string) => { let out = ""; for (const c of text) out += fold.get(c) ?? c; return out }
  const names = new Map<string, { area: Area; whole: boolean }[]>()
  const add = (name: string, area: Area, whole: boolean) => { names.get(name)?.push({ area, whole }) ?? names.set(name, [{ area, whole }]) }
  for (const area of areas) {
    const seen = new Set<string>()
    for (const written of [area.local, ...area.also]) {
      const full = folded(written), short = stem(full)
      if (!seen.has(full)) add(full, area, short !== full || ENDING.test(full) || area.level === 0 || area.country === "HK" || area.country === "MO")
      seen.add(full)
      // A township's bare name is too often part of a street's or a company's.
      if (area.level < 4 && !seen.has(short)) add(short, area, false)
      seen.add(short)
    }
  }

  function chain(text: string): Reading | undefined {
    const chars: string[] = [], raw: string[] = [], starts: number[] = [], ends: number[] = []
    const breaks = new Set([0])
    let at = 0
    for (const c of text) {
      for (const plain of c.normalize("NFKC")) {
        if (SEPARATOR.test(plain)) { breaks.add(chars.length); continue }
        chars.push(fold.get(plain) ?? plain); raw.push(plain); starts.push(at); ends.push(at + c.length)
      }
      at += c.length
    }
    let from = 0
    while (from < chars.length && /[〒\d]/u.test(chars[from])) from++
    breaks.add(from)

    const matches: Match[] = []
    for (let start = from; start < Math.min(chars.length, REACH); start++) {
      let name = ""
      for (let end = start + 1; end <= Math.min(chars.length, start + LONGEST_NAME); end++) {
        name += chars[end - 1]
        for (const { area, whole } of names.get(name) ?? []) {
          let stop = end
          const rest = chars.slice(end, end + 6).join("")
          if (!whole) {
            if (STREET.test(rest)) continue
            // The ending may be another one than ours: counties become districts and cities all the time.
            const ending = rest.match(/^(?:自治[区州县]|地区|[省市县区州盟旗镇乡府県])/u)?.[0]
            if (ending && !names.has(name + ending)) stop += ending.length
          }
          // A name written the way its own country writes it: 東区 in Japan, 东区 in China.
          const same = raw.slice(start, end).join("") === [...area.local].slice(0, end - start).join("")
          matches.push({ area, start, end: stop, whole, swapped: stop > end, score: end - start + (stop - end) / 2 + (whole ? 0.5 : 0) + (same ? 0.4 : 0) })
        }
      }
    }
    const chains: Chain[] = []
    for (const m of matches) {
      const gap = (m.start - from) * SKIPPED
      let best: Chain = { last: m, score: m.score - (breaks.has(m.start) ? Math.min(gap, 0.5) : gap), levels: +(m.area.level > 0), first: m.start }
      for (const before of chains) {
        const { last } = before
        if (last.end > m.start || m.start - last.end > 8 || !isWithin(m.area, last.area)) continue
        const score = before.score + m.score - (m.start - last.end) * SKIPPED
        if (score > best.score) best = { last: m, before, score, levels: before.levels + 1, first: before.first }
      }
      chains.push(best)
    }
    return { chains: chains.sort((a, b) => b.score - a.score), chars, from, starts, ends }
  }

  function best(text: string) {
    const reading = chain(text)
    const [top] = reading?.chains ?? []
    if (!reading || !top || top.score <= 0) return
    // Namesakes: as good a reading of the same characters.
    const same = reading.chains.filter((c) => c.score > top.score - 0.01 && c.last.end === top.last.end)
    return { ...reading, top, areas: [...new Set(same.map((c) => c.last.area))] }
  }

  function sure({ top, chars, from }: NonNullable<ReturnType<typeof best>>) {
    const left = chars.length - top.last.end
    const countryNamed = (() => { for (let c = top.before; c; c = c.before) if (!c.last.area.level) return true; return false })()
    if (top.levels >= 2) return top.first === from ? 0.97 : 0.9
    if (top.first !== from) return top.last.whole ? 0.4 : 0.1
    if (top.last.whole || countryNamed) return left ? 0.8 : 0.92
    return left ? 0.25 : 0.5
  }

  return {
    read(text: string) {
      const found = best(text)
      if (!found) return []
      const { top, starts, ends } = found
      return answersFor(found.areas, sure(found), starts[top.first], ends[top.last.end - 1])
    },
    /** The same place in Latin letters, which the forward package reads best. */
    rewrite(text: string) {
      const found = best(text)
      if (!found || sure(found) < 0.5) return []
      return answersFor(found.areas.slice(0, 1), 1, 0, 0).map(({ name, region, country }) => [name, region === name ? "" : region, new Intl.DisplayNames("en", { type: "region" }).of(country)].filter(Boolean).join(", "))
    },
  }
}
