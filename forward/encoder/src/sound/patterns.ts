import { SOUNDS } from "./sounds.ts"

const MAX_QUERY = 48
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
