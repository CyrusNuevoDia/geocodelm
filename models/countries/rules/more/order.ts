// What a place's names in other scripts are worth, against a settlement: how many people would ask by them, for every byte they take.
const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise

/** Searches for a place from people who read another script, against those from the people who live there. */
export const VISIT = +option("visit", "0.1")
/**
 * People of a settlement that nobody counted, at least. Where counts leave some over it comes to 460 (Iran) to 6,100 (Egypt).
 * In the USA and Russia counts overlap and leave none.
 */
export const LEAST = +option("least", "500")

/** Millions of people who read each script, of 8,000. */
const READERS: [RegExp, number][] = [
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 120], [/\p{Script=Han}/u, 1400], [/\p{Script=Hangul}/u, 80], [/\p{Script=Cyrillic}/u, 250], [/\p{Script=Arabic}/u, 650],
  [/\p{Script=Devanagari}/u, 650], [/\p{Script=Bengali}/u, 270], [/\p{Script=Tamil}/u, 80], [/\p{Script=Telugu}/u, 90], [/\p{Script=Gujarati}/u, 60], [/\p{Script=Kannada}/u, 50],
  [/\p{Script=Malayalam}/u, 35], [/\p{Script=Gurmukhi}/u, 35], [/\p{Script=Thai}/u, 60], [/\p{Script=Greek}/u, 12], [/\p{Script=Hebrew}/u, 9], [/\p{Script=Georgian}/u, 4], [/\p{Script=Armenian}/u, 4],
]
const LATIN = 4800
export const scriptOf = (name: string) => READERS.findIndex(([script]) => script.test(name))
/** Share of the world's people who read a script. -1 is a script that isn't listed. */
export const share = (script: number, latin = false) => (latin ? LATIN : (READERS[script]?.[1] ?? 2)) / 8000

/** Bytes after brotli, about: a settlement takes 7, and another name one and then some for each letter. */
export const TOWN_BYTES = 7
export const bytesOf = (n: string) => { let sum = 1; for (const c of n) sum += c < "\x7f" ? 0.5 : c < "\u2e80" ? 0.65 : 1.6; return sum }

/** Whether the reader finds a name by one that's stored already: it forgives one letter in five and two in eight. */
function alike(a: string, b: string) {
  const limit = Math.min(a.length, b.length) >= 8 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0
  if (!limit || Math.abs(a.length - b.length) > limit) return false
  let before = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const now = [i]
    for (let j = 1; j <= b.length; j++) now.push(Math.min(before[j] + 1, now[j - 1] + 1, before[j - 1] + +(a[i - 1] !== b[j - 1])))
    before = now
  }
  return before[b.length] <= limit
}

/** Names in one script, the most telling first, with the part of its readers who would use each. The spelling closest to the others stands for them. */
export function inOrder(names: string[], known: string[] = []) {
  const ranked = names.length < 3 ? names : names.map((n) => [names.filter((m) => alike(n, m)).length, n] as const).sort((a, b) => b[0] - a[0]).map(([, n]) => n)
  const kept: string[] = []
  return ranked.map((name) => {
    if ([...known, ...kept].some((k) => alike(k, name))) return { name, part: 0.1 }
    return { name, part: 1 / kept.push(name) }
  })
}
