import { answersFor, isWithin } from "./areas.ts"
import { soundOf, stem, type Area, type Data } from "./data.ts"
import { foldLatin } from "./words.ts"

type Word = { text: string; raw: string; start: number; end: number; noise: boolean }
type Match = { area: Area; from: number; to: number; typed: boolean }
type Chain = { last: Match; leaf: Match; before?: Chain; words: number; levels: number; first: number }

const words = (list: string) => new Set(list.split(" "))
/** Words that say what kind of area a name is. The first list is hardly used outside China and Japan. */
const LOCAL_KINDS = words("shi xian qu zhen xiang sheng zizhixian zizhizhou zizhiqu diqu qi ku ken gun cho chou machi mura")
const ENGLISH_KINDS = words("county district city prefecture province ward town township village municipality banner dist pref prov")
const OTHER_NOISE = words("fu to son meng autonomous region of the and no")
const PEOPLES = words("hui zhuang uyghur uygur tibetan miao yi dai dong bai yao tujia hani mongol mongolian kazakh korean manchu li qiang buyi shui")
const COUNTRY: Record<string, string> = { china: "CN", prc: "CN", cn: "CN", japan: "JP", jp: "JP", taiwan: "TW", tw: "TW", roc: "TW" }
const LONGEST_NAME = 5
/** People write Osaka, Oosaka and Ohsaka. */
const shortVowels = (name: string) => name.replace(/ou|oo|oh(?![aiueoy])/g, "o").replace(/uu/g, "u")

export function openLatin({ areas, pinyin, fold }: Data) {
  const names = new Map<string, Area[]>()
  for (const area of areas) {
    if (area.level < 1 || area.level > 3) continue
    const keys = new Set([area.latin, ...(area.country === "CN" || area.country === "TW" ? [soundOf([...stem(area.local)].map((c) => fold.get(c) ?? c).join(""), pinyin)] : [])].map((n) => shortVowels(foldLatin(n).replaceAll(" ", ""))))
    for (const key of keys) if (key.length > 1) names.get(key)?.push(area) ?? names.set(key, [area])
  }

  function read(text: string) {
    const found: Word[] = [...text.matchAll(/[\p{L}\p{M}'’ʻ`]+|\d[\d-]*/gu)].map((m) => {
      const word = m[0].normalize("NFKD").replace(/[\p{M}'’ʻ`]/gu, "").toLowerCase()
      const digits = /^\d/.test(word)
      return { text: word, raw: m[0], start: m.index, end: m.index + m[0].length, noise: digits || (!/['’ʻ`]/.test(m[0]) && (LOCAL_KINDS.has(word) || ENGLISH_KINDS.has(word) || OTHER_NOISE.has(word) || word in COUNTRY || word.length === 1)) }
    })
    if (found.length < 2 || found.length > 40) return []
    const autonomous = found.some((w) => /^(?:autonomous|zizhi)/.test(w.text))
    if (autonomous) for (let i = found.length - 2; i >= 0; i--) if (PEOPLES.has(found[i].text) || (/zu$/.test(found[i].text) && found[i + 1].noise)) found[i].noise = true
    const country = found.map((w) => COUNTRY[w.text]).findLast(Boolean)

    const matches: Match[] = []
    for (let from = 0; from < found.length; from++) {
      let name = ""
      for (let to = from + 1; to <= Math.min(found.length, from + LONGEST_NAME); to++) {
        if (/^\d/.test(found[to - 1].text)) break
        name += found[to - 1].text
        if (to === from + 1 && found[from].noise) { if (!LOCAL_KINDS.has(name) || to < found.length && !found[to].noise) continue }
        for (const area of names.get(shortVowels(name)) ?? []) {
          if (country && area.country !== country && !(country === "CN" && area.country !== "JP")) continue
          const next = found[to]?.text ?? ""
          matches.push({ area, from, to, typed: LOCAL_KINDS.has(next) || ENGLISH_KINDS.has(next) || (autonomous && !!found[to]?.noise) })
        }
      }
    }
    const between = (from: number, to: number) => found.slice(from, to).every((w) => w.noise)
    const done: Chain[] = []
    for (const upward of [true, false]) {
      const chains: Chain[] = []
      for (const m of matches) {
        let best: Chain = { last: m, leaf: m, words: m.to - m.from, levels: 1, first: m.from }
        for (const before of chains) {
          const p = before.last
          if (p.to > m.from || !between(p.to, m.from) || !(upward ? isWithin(p.area, m.area) : isWithin(m.area, p.area))) continue
          const count = before.words + m.to - m.from
          if (count > best.words || (count === best.words && before.levels + 1 > best.levels)) best = { last: m, leaf: upward ? before.leaf : m, before, words: count, levels: before.levels + 1, first: before.first }
        }
        chains.push(best)
      }
      // From small to large the text ends with the largest, and from large to small it begins with it.
      done.push(...chains.filter((c) => (upward ? between(c.last.to, found.length) : between(0, c.first))))
    }
    const top = done.sort((a, b) => b.words + b.levels / 2 + +b.leaf.typed / 4 - (a.words + a.levels / 2 + +a.leaf.typed / 4))[0]
    if (!top) return []
    const ties = done.filter((c) => c.words === top.words && c.levels === top.levels && c.leaf.typed === top.leaf.typed && c.first === top.first)
    const local = LOCAL_KINDS.has(found[top.leaf.to]?.text ?? "")
    const confidence = top.levels >= 2 ? (top.leaf.typed || country ? 0.95 : 0.9) : top.leaf.typed ? (country || local ? 0.75 : 0.3) : 0
    if (!confidence) return []
    const start = Math.min(top.first, top.last.from), end = Math.max(top.last.to, top.leaf.to)
    return answersFor([...new Set(ties.map((c) => c.leaf.area))], confidence, found[start].start, found[end - 1].end)
  }
  return { read }
}
