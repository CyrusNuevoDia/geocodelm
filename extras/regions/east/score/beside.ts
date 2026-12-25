import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { open, type Answer } from "../src/index.ts"

type Hit = { lat: number; lng: number; name: string; region?: string; country?: string; confidence: number }
/** From here up the module's answer goes before the forward package's, whatever that says of itself. Below, the surer one wins. */
export const SURE = 0.8
export const settle = (own: Answer | undefined, hit: Hit | null): Hit | null => (own && (own.confidence >= SURE || own.confidence > (hit?.confidence ?? 0)) ? own : hit)

/** A forward package with the eastern half beside it. */
export async function beside(dir: string, bin: string) {
  const forward = await (await import(pathToFileURL(resolve(dir, "dist/index.js")).href)).open()
  const regions = open(new Uint8Array(readFileSync(bin)))
  return {
    regions,
    alone: (text: string): Hit | null => forward.forward(text),
    forward: (text: string): Hit | null => settle(regions.read(text)[0], forward.forward(text)),
  }
}
