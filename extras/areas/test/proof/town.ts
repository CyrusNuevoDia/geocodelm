// The perfect answers, each called a town. Only rows where a town is fair, or nothing is, may still count.
import { open as openPerfect } from "./perfect.ts"
export async function open() {
  const perfect = await openPerfect()
  return { forward: (...asked: Parameters<typeof perfect.forward>) => { const hit = perfect.forward(...asked); return hit && { ...hit, kind: "town" } } }
}
