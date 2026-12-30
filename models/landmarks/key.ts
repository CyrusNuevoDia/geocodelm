// Turns a name of a sight into the key it is stored and looked up under, so that "Museo del Prado", "Prado Museum" and "the prado museum" are one.
// The builder and the reader both use this, so a change here means new packs.
import { fold, RUNS_ON } from "../countries/engine/fold.ts"

export type Words = { words: Record<string, string>; endings: Record<string, string> }
/** Words that people leave out or write in another language. */
const DULL = new Set("the of de la le les du des d l and et y e und der die das den dem del della delle dei degli di da do dos das el los las il lo i gli in at a an en im am zu zum zur von vom van het op al s på och og w na v u z ve ja dan".split(" "))

export type Steps = { sort?: boolean; words?: boolean; endings?: boolean; loose?: boolean }
const ALL: Steps = { sort: true, words: true, endings: true, loose: true }

export function keyMaker({ words, endings }: Words, steps: Steps = ALL) {
  const meaning = new Map(Object.entries(words)), ends = new Map(Object.entries(endings))
  const longest = Math.max(0, ...[...ends.keys()].map((e) => e.length))
  const seen = new Map<string, string[]>()
  /** "nikolaikirche" is "nikolai" and "church". */
  function parts(word: string): string[] {
    const known = steps.words ? meaning.get(word) : undefined
    if (known) return [known]
    if (steps.endings)
      for (let n = Math.min(longest, word.length - (RUNS_ON.test(word) ? 1 : 3)); n > 0; n--) {
        const end = ends.get(word.slice(-n))
        if (end) return [...parts(word.slice(0, -n)), end]
      }
    return [word]
  }
  /** Spellings that people mix up, and that hardly ever tell two sights apart. */
  const loose = (word: string) => (steps.loose && /^[a-z]{4,}$/.test(word) ? word.replace(/ph/g, "f").replace(/ck|c(?![eiyh])|q/g, "k").replace(/y/g, "i").replace(/z/g, "s").replace(/w/g, "v").replace(/(?<=[^aeiou])h/g, "").replace(/(.)\1+/g, "$1") : word)
  function read(word: string) {
    const known = seen.get(word)
    if (known) return known
    if (seen.size >= 16_384) seen.clear()
    const out = parts(word).map(loose)
    seen.set(word, out)
    return out
  }
  return (name: string) => {
    const all = fold(name.replace(/\([^)]*\)/g, " ")).split(/[ ,]+/).filter(Boolean)
    const kept = steps.sort ? all.filter((w) => !DULL.has(w)) : all
    const out = (kept.length ? kept : all).flatMap(read)
    return steps.sort ? [...new Set(out)].sort().join(" ") : out.join("")
  }
}
