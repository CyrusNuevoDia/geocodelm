// STORE=<file> node extras/regions/test/score.ts forward/places/regional.ts
//
// Lets the regional searches ask a file from build.ts by itself: the whole search, then what's before the first comma.
import { readFileSync } from "node:fs"
import { fold } from "../table/src/text.ts"
import { open as openStore } from "./reader.ts"

export async function open() {
  const { find } = openStore(new Uint8Array(readFileSync(process.env.STORE!)))
  return { forward: (text: string) => find(fold(text)) ?? find(fold(text.split(",")[0])) }
}
