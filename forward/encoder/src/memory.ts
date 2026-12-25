import { hearings } from "./sound/hear.ts"
import { likeliest } from "./sound/patterns.ts"
import { SOUNDS } from "./sound/sounds.ts"
import { normaliseQuery } from "./text.ts"

/** Sounds that spellings of one name often swap share a letter here. Vowels all count as "a", and h isn't heard. */
const CLASSES = new Map(["aeiouY", "pb", "fvw", "td", "szSZCJc", "kgx", "l", "r", "nmN"].flatMap((group) => [...group].map((sound) => [sound, group[0]] as const)))

/** The bare bones of a name in any script: "Beersheba" and "באר שבע" come out much alike. Chinese characters stay as they are. */
export function skeleton(text: string) {
  const words = text.toLowerCase().normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
  if (!words.length) return ""
  const [plain] = hearings(words, () => "")
  let out = ""
  for (const code of likeliest(plain.heard)) {
    const sound = CLASSES.get(SOUNDS[code])
    if (sound && !out.endsWith(sound)) out += sound
  }
  return out || squash(text)
}
const squash = (text: string) => normaliseQuery(text).replace(/[ ,]/g, "")

function hash(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/**
 * Other names of places, squeezed into about 14 bits for how one sounds and a few more for how it's spelled.
 *
 * Entries are pairs of a sound hash and a place, sorted, so that each costs barely more than its hash. A name finds its place
 * by sound, which also works for spellings nobody listed. Chance matches are common, so the model still has to pick.
 */
export function packMemory(entries: { text: string; place: number; heardOnly?: boolean }[], places: number, soundBits: number, checkBits: number) {
  const checks = new Map<number, Set<number>>()
  for (const { text, place, heardOnly } of entries) {
    const value = (hash(skeleton(text)) >>> (32 - soundBits)) * places + place
    if (!checks.has(value)) checks.set(value, new Set())
    if (checkBits && !heardOnly) checks.get(value)!.add(hash(squash(text)) >>> (32 - checkBits))
  }
  const values = [...checks.keys()].sort((a, b) => a - b)
  const gaps = values.map((v, i) => v - (values[i - 1] ?? 0))
  const planes = Math.ceil(Math.log2(gaps.reduce((a, b) => Math.max(a, b)) + 1) / 8)
  const counts = values.map((v) => checks.get(v)!.size)
  const all = values.flatMap((v) => [...checks.get(v)!].sort((a, b) => a - b))
  const out = new Uint8Array(20 + planes * gaps.length + counts.length + Math.ceil((all.length * checkBits) / 8))
  out.set(new Uint8Array(Uint32Array.of(gaps.length, soundBits, planes, checkBits, all.length).buffer))
  gaps.forEach((gap, i) => {
    for (let p = 0; p < planes; p++, gap = Math.floor(gap / 256)) out[20 + p * gaps.length + i] = gap % 256
  })
  out.set(counts, 20 + planes * gaps.length)
  const at = 20 + (planes + 1) * gaps.length
  all.forEach((check, i) => {
    for (let b = 0; b < checkBits; b++) if ((check >> b) & 1) out[at + ((i * checkBits + b) >> 3)] |= 1 << ((i * checkBits + b) & 7)
  })
  return out
}

export function openMemory(file: ArrayBuffer, places: number) {
  const [count, soundBits, planes, checkBits] = new Uint32Array(file, 0, 5)
  const bytes = new Uint8Array(file, 20)
  const counts = bytes.subarray(planes * count)
  const checks = counts.subarray(count)
  const owners = new Uint32Array(count)
  const starts = new Uint32Array(2 ** soundBits + 1)
  const checked = new Uint32Array(count + 1)
  let value = 0
  for (let i = 0; i < count; i++) {
    let gap = 0
    for (let p = planes - 1; p >= 0; p--) gap = gap * 256 + bytes[p * count + i]
    value += gap
    const sound = Math.floor(value / places)
    owners[i] = value - sound * places
    starts[sound + 1]++
    checked[i + 1] = checked[i] + counts[i]
  }
  for (let h = 0; h < 2 ** soundBits; h++) starts[h + 1] += starts[h]
  const check = (i: number) => {
    let out = 0
    for (let b = 0; b < checkBits; b++) out |= ((checks[(i * checkBits + b) >> 3] >> ((i * checkBits + b) & 7)) & 1) << b
    return out
  }

  /** Places with a name that sounds like this, and those among them that also spell it this way. Some of both match by chance. */
  return (text: string) => {
    const sound = hash(skeleton(text)) >>> (32 - soundBits)
    const spelling = hash(squash(text)) >>> (32 - checkBits)
    const heard = Array.from(owners.subarray(starts[sound], starts[sound + 1]))
    const spelled = heard.filter((_, j) => {
      const entry = starts[sound] + j
      for (let i = checked[entry]; checkBits && i < checked[entry + 1]; i++) if (check(i) === spelling) return true
      return false
    })
    return { heard, spelled }
  }
}
