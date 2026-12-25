import { openAustralia } from "./australia.ts"
import { openData } from "./data.ts"
import { openHan } from "./han.ts"
import { openLatin } from "./latin.ts"

/** `kind` is "region" for a province, prefecture of Japan or state, and "town" for everything below. `confidence` is the chance that it's within 25 km. */
export type Answer = { name: string; region: string; country: string; lat: number; lng: number; kind: "town" | "region"; confidence: number; start: number; end: number }
export type Regions = { read(text: string): Answer[]; rewrite(text: string): string[] }

const LONGEST = 300
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** Addresses of China, Japan, Taiwan, Hong Kong, Macau and Australia. `bytes` is one of dist/'s files. Nothing is unpacked before a text needs it. */
export function open(bytes: Uint8Array): Regions {
  let parts: ReturnType<typeof unpack> | undefined
  function unpack() {
    const data = openData(bytes)
    return { han: openHan(data), latin: openLatin(data), australia: openAustralia(data) }
  }
  const usable = (text: string) => text.length <= LONGEST && /\p{L}/u.test(text)
  return {
    read(text) {
      if (!usable(text)) return []
      const { han, latin, australia } = (parts ??= unpack())
      if (HAN.test(text)) return han.read(text)
      const [asian, australian] = [latin.read(text), australia.read(text)]
      return [...asian, ...australian].sort((a, b) => b.confidence - a.confidence)
    },
    rewrite(text) {
      if (!usable(text)) return []
      const { han, australia } = (parts ??= unpack())
      return HAN.test(text) ? han.rewrite(text) : australia.rewrite(text)
    },
  }
}
