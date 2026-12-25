import { tune } from "./tune.ts"
import { adjacent } from "./letters.ts"
import { MAX_QUERY, type Pattern, toByte } from "./kernel.ts"
import { added, dropped, SOUNDS, swapCosts } from "./sounds.ts"

/** Nats per slip of the finger: about one in thirty letters goes wrong, and each kind of slip is equally common. */
export const TYPO = { slip: tune("slip", 3.3), neighbour: tune("neighbour", 5), other: tune("other", 8.5) }

const LETTERS = "\0abcdefghijklmnopqrstuvwxyz 0123"
const keyboard = LETTERS.split("").map((a) => Uint8Array.from(LETTERS, (b) => toByte(a === b ? 0 : adjacent(a, b) ? TYPO.neighbour : TYPO.other)))

/** Matches names that differ from the query by typing slips. */
export function typoPattern(codes: Uint8Array): Pattern {
  codes = codes.slice(0, MAX_QUERY).map((c) => (c < 32 ? c : 28 + (c & 3)))
  const subs = new Uint8Array(codes.length * 32)
  codes.forEach((c, i) => subs.set(keyboard[c], i * 32))
  const doubled = (i: number) => codes[i] === codes[i - 1] || codes[i] === codes[i + 1]
  return {
    codes,
    subs,
    ins: codes.map((_, i) => toByte(doubled(i) ? TYPO.slip : TYPO.other)),
    dels: Uint8Array.from({ length: 32 }, (_, c) => (c ? toByte(TYPO.slip) : 0)),
    swap: toByte(TYPO.slip),
  }
}

export const SOUND = { alternative: tune("alternative", 0.7), optional: tune("optional", 0.6), ending: tune("ending", 1.5) }

/** Reads the notation of scripts.ts into one entry per position: "[xh]" is x or h, "u?" is often not there, "u~" sometimes. */
export function parseSounds(text: string) {
  const heard: { sounds: string; optional: string }[] = []
  for (const [, group, single, optional] of text.matchAll(/(?:\[([^\]]+)\]|([^\s]))([?~]?)/g)) {
    const sounds = group ?? single
    if (heard.at(-1)?.sounds === sounds) continue
    heard.push({ sounds, optional })
  }
  return heard.slice(0, MAX_QUERY)
}
export type Heard = ReturnType<typeof parseSounds>

/** Codes of the likeliest reading. */
export const likeliest = (heard: Heard) => Uint8Array.from(heard, ({ sounds }) => SOUNDS.indexOf(sounds[0]))

/** Matches names that sound like the query. `silent` scales the cost of vowels that the query leaves out. */
export function soundPattern(heard: Heard, silent: number): Pattern {
  const subs = new Uint8Array(heard.length * 32)
  heard.forEach(({ sounds }, i) => {
    for (let code = 1; code < SOUNDS.length; code++) {
      let cost = Infinity
      for (let k = 0; k < sounds.length; k++) cost = Math.min(cost, k * SOUND.alternative + swapCosts[SOUNDS.indexOf(sounds[k])][code])
      subs[i * 32 + code] = toByte(cost)
    }
    subs[i * 32] = 255
  })
  return {
    codes: likeliest(heard),
    subs,
    ins: Uint8Array.from(heard, ({ sounds, optional }) => toByte(optional === "?" ? SOUND.optional : optional ? SOUND.ending : added(sounds[0]))),
    dels: Uint8Array.from({ length: 32 }, (_, c) => (c < SOUNDS.length ? toByte(dropped(SOUNDS[c]) * ("aeiouY".includes(SOUNDS[c]) ? silent : 1)) : 255)),
    swap: 0,
  }
}
