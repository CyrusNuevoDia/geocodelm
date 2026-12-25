// The country files with the country given, silent below a confidence: CUT=0.1 node packs/judge/score.ts cloud/try/given-cut.ts --given
import { geocode as ask } from "../../packs/engine/given.ts"
const cut = +(process.env.CUT ?? 0)
export const geocode = (text: string, options: { country: string }) => { const hit = ask(text, options); return hit && hit.confidence >= cut ? hit : null }
